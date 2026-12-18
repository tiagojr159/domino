<?php
declare(strict_types=1);

final class ScoringService
{
    public static function batida(array $tile, ?int $leftEnd, ?int $rightEnd, bool $hasBoard): array
    {
        $crossed = $hasBoard && (($tile['a'] === $leftEnd && $tile['b'] === $rightEnd)
            || ($tile['b'] === $leftEnd && $tile['a'] === $rightEnd));
        if ($crossed && $tile['a'] === $tile['b']) return ['points' => 4, 'kind' => 'carroça cruzada'];
        if ($crossed) return ['points' => 3, 'kind' => 'lá e ló'];
        if ($tile['a'] === $tile['b']) return ['points' => 2, 'kind' => 'carroça'];
        return ['points' => 1, 'kind' => 'simples'];
    }

    public static function closing(array $hands): array
    {
        $playerTotals = [0, 0, 0, 0];
        foreach ($hands as $seat => $hand) {
            foreach ($hand as $tile) $playerTotals[$seat] += $tile['a'] + $tile['b'];
        }
        $lowestHandTotals = [
            min($playerTotals[0], $playerTotals[2]),
            min($playerTotals[1], $playerTotals[3]),
        ];
        $teamTotals = [
            $playerTotals[0] + $playerTotals[2],
            $playerTotals[1] + $playerTotals[3],
        ];
        $winner = $lowestHandTotals[0] === $lowestHandTotals[1]
            ? null
            : ($lowestHandTotals[0] < $lowestHandTotals[1] ? 0 : 1);
        $winnerSeat = null;
        if ($winner !== null) {
            $teamSeats = $winner === 0 ? [0, 2] : [1, 3];
            $winnerSeat = $playerTotals[$teamSeats[0]] <= $playerTotals[$teamSeats[1]]
                ? $teamSeats[0]
                : $teamSeats[1];
        }
        return [
            'winnerTeam' => $winner,
            'points' => $winner === null ? 0 : 1,
            'kind' => $winner === null ? 'empate no fechamento' : 'fechamento',
            'winnerSeat' => $winnerSeat,
            'reason' => 'fechamento',
            'pipTotals' => null,
            'teamPipTotals' => $teamTotals,
            'playerPipTotals' => $playerTotals,
            'lowestHandTotals' => $lowestHandTotals,
            'tieBreakRequired' => $winner === null,
        ];
    }
}
