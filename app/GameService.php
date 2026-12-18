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
        $players = [null, null, null, null];
        $teamSeats = [0 => [0, 2], 1 => [1, 3]];
        $nextSeat = [0 => 0, 1 => 0];
        foreach ($room['humanMembers'] as $member) {
            $team = (int)($member['team'] ?? (count(array_filter($players)) % 2));
            $seat = $teamSeats[$team][$nextSeat[$team]++] ?? null;
            if ($seat === null) throw new DomainException('Há jogadores demais na equipe ' . ($team === 0 ? 'A' : 'B') . '.');
            $players[$seat] = ['id' => $member['id'], 'name' => $member['name'], 'type' => 'human', 'team' => $team];
        }
        $botsToAdd = (int)($room['botCount'] ?? (4 - count($room['humanMembers'])));
        $added = 0;
        foreach ($players as $seat => $player) {
            if ($player !== null || $added >= $botsToAdd) continue;
            $team = (int)($room['botTeams'][$added] ?? ($seat % 2));
            $players[$seat] = ['id' => 'bot-' . $seat, 'name' => 'Bot ' . ($seat + 1), 'type' => 'bot', 'team' => $team];
            $added++;
        }
        if ($added < $botsToAdd || count(array_filter($players)) !== 4) throw new DomainException('Adicione bots suficientes para preencher os quatro lugares.');
        $room['players'] = $players;
        $room['status'] = 'playing';
        $room['round'] = DominoGame::newRound($players, 1);
        $room['startedAt'] = time();
    }

    public static function advance(array &$room, array &$state): void
    {
        if ($room['status'] === 'intermission' && ($room['nextRoundAt'] ?? PHP_INT_MAX) <= time()) {
            $room['replayRounds'][$room['round']['number']] = ['number' => $room['round']['number'], 'events' => $room['round']['events']];
            $previousResult = $room['round']['roundResult'] ?? null;
            $winnerSeat = isset($previousResult['winnerSeat']) ? (int)$previousResult['winnerSeat'] : null;
            $doubleTwelve = !empty($room['pendingDoubleTwelve']);
            $room['round'] = DominoGame::newRound($room['players'], $room['round']['number'] + 1, $winnerSeat, $doubleTwelve);
            unset($room['pendingDoubleTwelve']);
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
        $room['round']['players'] = $room['players'];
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
        $room['round']['players'] = $room['players'];
        $result = DominoGame::play($room['round'], $seat, $tileKey, $side);
        if (array_key_exists('winnerTeam', $result)) self::roundFinished($room, $result, $state);
        self::advance($room, $state);
    }

    public static function humanPass(array &$room, int $seat, array &$state): void
    {
        $room['round']['players'] = $room['players'];
        $result = DominoGame::pass($room['round'], $seat);
        if ($result !== null) self::roundFinished($room, $result, $state);
        self::advance($room, $state);
    }

    private static function roundFinished(array &$room, array $result, array &$state): void
    {
        if (!array_key_exists('winnerTeam', $result)) return;
        if (!empty($room['round']['doubleTwelve']) && $result['winnerTeam'] !== null) {
            $result['points'] = 2;
            $result['kind'] = 'rodada de desempate com carroça de 12';
            $lastEvent = array_key_last($room['round']['events']);
            if ($lastEvent !== null && ($room['round']['events'][$lastEvent]['type'] ?? '') === 'round_end') {
                $room['round']['events'][$lastEvent]['result'] = $result;
            }
        }
        if (($result['reason'] ?? null) === 'fechamento' && $result['winnerTeam'] === null) {
            $room['pendingDoubleTwelve'] = true;
        }
        if ($result['winnerTeam'] !== null && $result['points'] > 0) {
            $room['score'][$result['winnerTeam']] += $result['points'];
        }
        $room['round']['roundResult'] = $result;
        $room['replayRounds'][$room['round']['number']] = ['number' => $room['round']['number'], 'events' => $room['round']['events']];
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
            // Keep the completed round visible for 10 seconds, then animate
            // the shuffle for 5 seconds before dealing the next round.
            $room['nextRoundAt'] = time() + 15;
        }
    }
}
