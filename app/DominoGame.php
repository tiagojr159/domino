<?php
declare(strict_types=1);

final class DominoGame
{
    public static function newRound(array $players, int $roundNumber, ?int $nextOpeningSeat = null, bool $doubleTwelve = false): array
    {
        $tiles = [];
        $maxPip = $doubleTwelve ? 12 : 6;
        for ($a = 0; $a <= $maxPip; $a++) {
            for ($b = $a; $b <= $maxPip; $b++) {
                $tiles[] = ['key' => $a . '-' . $b, 'a' => $a, 'b' => $b];
            }
        }
        for ($i = count($tiles) - 1; $i > 0; $i--) {
            $j = random_int(0, $i);
            [$tiles[$i], $tiles[$j]] = [$tiles[$j], $tiles[$i]];
        }
        if ($doubleTwelve) {
            $openingIndex = array_search('12-12', array_column($tiles, 'key'), true);
            if ($openingIndex !== false) [$tiles[0], $tiles[$openingIndex]] = [$tiles[$openingIndex], $tiles[0]];
        }
        $hands = [[], [], [], []];
        for ($i = 0; $i < 24; $i++) {
            $hands[$i % 4][] = $tiles[$i];
        }

        $openingSeat = 0;
        $openingTile = null;
        $bestDouble = -1;
        foreach ($hands as $seat => $hand) {
            foreach ($hand as $tile) {
                if ($tile['a'] === $tile['b'] && $tile['a'] > $bestDouble) {
                    $bestDouble = $tile['a'];
                    $openingSeat = $seat;
                    $openingTile = $tile['key'];
                }
            }
        }
        if ($openingTile === null) {
            $bestSum = -1;
            foreach ($hands as $seat => $hand) {
                foreach ($hand as $tile) {
                    $sum = $tile['a'] + $tile['b'];
                    if ($sum > $bestSum) {
                        $bestSum = $sum;
                        $openingSeat = $seat;
                        $openingTile = $tile['key'];
                    }
                }
            }
        }

        if ($nextOpeningSeat !== null && isset($hands[$nextOpeningSeat])) {
            $openingSeat = $nextOpeningSeat;
            $openingTile = null;
        }
        if ($doubleTwelve) {
            $openingSeat = 0;
            $openingTile = '12-12';
        }

        return [
            'number' => $roundNumber,
            'players' => $players,
            'doubleTwelve' => $doubleTwelve,
            'hands' => $hands,
            'dorme' => array_slice($tiles, 24),
            'board' => [],
            'leftEnd' => null,
            'rightEnd' => null,
            'currentSeat' => $openingSeat,
            'openingSeat' => $openingSeat,
            'openingTileKey' => $openingTile,
            'openingAnyTile' => $nextOpeningSeat !== null,
            'anchorTileKey' => null,
            'passStreak' => 0,
            'passHistory' => [],
            'events' => [],
            'status' => 'playing',
            'roundResult' => null,
        ];
    }

    public static function play(array &$round, int $seat, string $tileKey, string $side, ?string $strategy = null): array
    {
        if ($round['status'] !== 'playing' || $round['currentSeat'] !== $seat) {
            throw new DomainException('Ainda não é a sua vez.');
        }
        $options = DominoRules::legalOptions($round, $seat);
        if (!isset($options[$tileKey]) || !in_array($side, $options[$tileKey], true)) {
            throw new DomainException('Essa pedra não pode ser jogada nessa ponta.');
        }
        $index = null;
        foreach ($round['hands'][$seat] as $i => $candidate) {
            if ($candidate['key'] === $tileKey) {
                $index = $i;
                $tile = $candidate;
                break;
            }
        }
        if ($index === null) {
            throw new DomainException('A pedra não está na sua mão.');
        }

        $leftBefore = $round['leftEnd'];
        $rightBefore = $round['rightEnd'];
        array_splice($round['hands'][$seat], $index, 1);

        $firstTile = count($round['board']) === 0;
        if ($firstTile) $round['anchorTileKey'] = $tileKey;
        $orientation = DominoRules::orient($tile, $side, $leftBefore, $rightBefore, $firstTile);
        $oriented = $orientation['oriented'];
        if ($firstTile) {
            $round['leftEnd'] = $tile['a'];
            $round['rightEnd'] = $tile['b'];
        } elseif ($side === 'left') {
            $round['leftEnd'] = $orientation['newEnd'];
        } else {
            $round['rightEnd'] = $orientation['newEnd'];
        }

        $boardEntry = [
            'tile' => $tile,
            'oriented' => $oriented,
            'side' => $side,
            'seat' => $seat,
        ];
        if (!$firstTile && $side === 'left') array_unshift($round['board'], $boardEntry);
        else $round['board'][] = $boardEntry;
        $playEvent = [
            'type' => 'play', 'seat' => $seat, 'tile' => $tile,
            'side' => $side, 'at' => time(), 'player' => $round['players'][$seat] ?? null,
        ];
        if ($strategy !== null && $strategy !== '') $playEvent['strategy'] = $strategy;
        $round['events'][] = $playEvent;
        $round['passStreak'] = 0;

        if (count($round['hands'][$seat]) === 0) {
            $score = ScoringService::batida($tile, $leftBefore, $rightBefore, !$firstTile);
            $result = [
                'winnerTeam' => $seat % 2,
                'points' => $score['points'],
                'kind' => $score['kind'],
                'winnerSeat' => $seat,
                'winningTileKey' => $tileKey,
                'reason' => 'batida',
                'pipTotals' => null,
            ];
            self::finishRound($round, $result);
            return $result;
        }

        $round['currentSeat'] = ($seat + 1) % 4;
        return [];
    }

    public static function pass(array &$round, int $seat): ?array
    {
        if ($round['status'] !== 'playing' || $round['currentSeat'] !== $seat) {
            throw new DomainException('Ainda não é a sua vez.');
        }
        if (!DominoRules::canPass($round, $seat)) {
            if (DominoRules::legalOptions($round, $seat)) {
                throw new DomainException('Você ainda tem uma pedra que pode jogar.');
            }
            throw new DomainException('Não é possível passar neste momento.');
        }
        $round['events'][] = ['type' => 'pass', 'seat' => $seat, 'at' => time(), 'player' => $round['players'][$seat] ?? null];
        $round['passHistory'][] = [
            'seat' => $seat,
            'left' => $round['leftEnd'],
            'right' => $round['rightEnd'],
        ];
        $round['passStreak']++;
        $round['currentSeat'] = ($seat + 1) % 4;
        if ($round['passStreak'] >= 4) {
            $result = ScoringService::closing($round['hands']);
            self::finishRound($round, $result);
            return $result;
        }
        return null;
    }

    private static function finishRound(array &$round, array $result): void
    {
        $round['status'] = 'finished';
        $round['roundResult'] = $result;
        $round['events'][] = ['type' => 'round_end', 'result' => $result, 'at' => time()];
    }
}
