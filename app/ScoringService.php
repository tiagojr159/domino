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
        $totals = [0, 0];
        foreach ($hands as $seat => $hand) {
            foreach ($hand as $tile) $totals[$seat % 2] += $tile['a'] + $tile['b'];
        }
        $winner = $totals[0] === $totals[1] ? null : ($totals[0] < $totals[1] ? 0 : 1);
        return [
            'winnerTeam' => $winner,
            'points' => $winner === null ? 0 : 1,
            'kind' => $winner === null ? 'empate no fechamento' : 'fechamento',
            'winnerSeat' => null,
            'reason' => 'fechamento',
            'pipTotals' => $totals,
        ];
    }
}
