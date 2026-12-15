<?php
declare(strict_types=1);

final class GameService
{
    private const BOT_THINK_SECONDS = 5;
    private const HUMAN_TURN_SECONDS = 30;

    public static function create(array $humanMembers, string $mode, int $targetScore, int $targetHumans = 1): array
    {
        $players = [];
        foreach (array_values($humanMembers) as $seat => $member) {
            $players[] = ['id' => $member['id'], 'name' => $member['name'], 'type' => 'human'];
        }
        $humanCount = count($players);
        for ($seat = $humanCount; $seat < 4; $seat++) {
            $players[] = ['id' => 'bot-' . $seat, 'name' => 'Bot ' . ($seat + 1), 'type' => 'bot'];
        }
        $room = [
            'id' => bin2hex(random_bytes(10)),
            'mode' => $mode,
            'status' => 'playing',
            'ownerId' => $humanMembers[0]['id'],
            'humanMembers' => array_values($humanMembers),
            'targetHumans' => $targetHumans,
            'targetScore' => $targetScore,
            'score' => [0, 0],
            'players' => $players,
            'round' => DominoGame::newRound($players, 1),
            'createdAt' => time(),
            'nextRoundAt' => null,
            'winnerTeam' => null,
            'finishedAt' => null,
        ];
        return $room;
    }

    public static function begin(array &$room): void
    {
        $players = [];
        foreach ($room['humanMembers'] as $member) {
            $players[] = ['id' => $member['id'], 'name' => $member['name'], 'type' => 'human'];
        }
        for ($seat = count($players); $seat < 4; $seat++) {
            $players[] = ['id' => 'bot-' . $seat, 'name' => 'Bot ' . ($seat + 1), 'type' => 'bot'];
        }
        $room['players'] = $players;
        $room['status'] = 'playing';
        $room['round'] = DominoGame::newRound($players, 1);
        $room['startedAt'] = time();
    }

    public static function advance(array &$room, array &$state): void
    {
        if ($room['status'] === 'intermission' && ($room['nextRoundAt'] ?? PHP_INT_MAX) <= time()) {
            $previousResult = $room['round']['roundResult'] ?? null;
            $winnerSeat = isset($previousResult['winnerSeat']) ? (int)$previousResult['winnerSeat'] : null;
            $room['round'] = DominoGame::newRound($room['players'], $room['round']['number'] + 1, $winnerSeat);
            $room['status'] = 'playing';
            $room['nextRoundAt'] = null;
            unset($room['botTurnSeat'], $room['botTurnAt']);
        }
        if ($room['status'] !== 'playing') {
            unset($room['botTurnSeat'], $room['botTurnAt']);
            return;
        }

        $seat = self::ensureBotTurnTimer($room, $state);
        if ($seat === null || (float)$room['botTurnAt'] > microtime(true)) return;

        unset($room['botTurnSeat'], $room['botTurnAt']);
        $round = $room['round'];
        $choice = BotAI::choose([
            'seat' => $seat,
            'hand' => $round['hands'][$seat],
            'legalOptions' => DominoRules::legalOptions($round, $seat),
            'leftEnd' => $round['leftEnd'],
            'rightEnd' => $round['rightEnd'],
            'board' => $round['board'],
            'passHistory' => $round['passHistory'],
            'events' => $round['events'],
        ]);
        if ($choice === null) {
            $result = DominoGame::pass($room['round'], $seat);
            if ($result !== null) self::roundFinished($room, $result, $state);
        } else {
            $result = DominoGame::play($room['round'], $seat, $choice['tileKey'], $choice['side'], $choice['strategy'] ?? null);
            if (array_key_exists('winnerTeam', $result)) self::roundFinished($room, $result, $state);
        }
        if ($room['status'] === 'playing') self::ensureBotTurnTimer($room, $state);
    }

    private static function ensureBotTurnTimer(array &$room, array $state): ?int
    {
        $seat = (int)$room['round']['currentSeat'];
        $participant = $room['players'][$seat];
        $seconds = $participant['type'] === 'bot' ? self::BOT_THINK_SECONDS : self::HUMAN_TURN_SECONDS;
        if (($room['botTurnSeat'] ?? null) !== $seat || !isset($room['botTurnAt'])) {
            $room['botTurnSeat'] = $seat;
            $room['botTurnAt'] = microtime(true) + $seconds;
        }
        return $seat;
    }

    public static function humanPlay(array &$room, int $seat, string $tileKey, string $side, array &$state): void
    {
        $result = DominoGame::play($room['round'], $seat, $tileKey, $side);
        if (array_key_exists('winnerTeam', $result)) self::roundFinished($room, $result, $state);
        self::advance($room, $state);
    }

    public static function humanPass(array &$room, int $seat, array &$state): void
    {
        $result = DominoGame::pass($room['round'], $seat);
        if ($result !== null) self::roundFinished($room, $result, $state);
        self::advance($room, $state);
    }

    private static function roundFinished(array &$room, array $result, array &$state): void
    {
        if (!array_key_exists('winnerTeam', $result)) return;
        if ($result['winnerTeam'] !== null && $result['points'] > 0) {
            $room['score'][$result['winnerTeam']] += $result['points'];
        }
        $room['round']['roundResult'] = $result;
        $room['roundEndedAt'] = microtime(true);
        if ($room['score'][0] >= $room['targetScore'] || $room['score'][1] >= $room['targetScore']) {
            if ($room['score'][0] === $room['score'][1]) {
                $room['winnerTeam'] = null;
            } else {
                $room['winnerTeam'] = $room['score'][0] > $room['score'][1] ? 0 : 1;
            }
            $room['status'] = 'finished';
            $room['finishedAt'] = time();
            RankingService::recordMatch($state, $room);
        } else {
            $room['status'] = 'intermission';
            $room['nextRoundAt'] = time() + 5;
        }
    }
}
