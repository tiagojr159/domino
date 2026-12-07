<?php
declare(strict_types=1);

final class DominoRules
{
    public static function legalOptions(array $round, int $seat): array
    {
        if ($round['status'] !== 'playing' || $round['currentSeat'] !== $seat) return [];
        $options = [];
        foreach ($round['hands'][$seat] as $tile) {
            $sides = [];
            if (count($round['board']) === 0) {
                if ($seat === $round['openingSeat'] && (!empty($round['openingAnyTile']) || $tile['key'] === $round['openingTileKey'])) $sides = ['right'];
            } else {
                if ($tile['a'] === $round['leftEnd'] || $tile['b'] === $round['leftEnd']) $sides[] = 'left';
                if ($tile['a'] === $round['rightEnd'] || $tile['b'] === $round['rightEnd']) $sides[] = 'right';
            }
            if ($sides) $options[$tile['key']] = array_values(array_unique($sides));
        }
        return $options;
    }

    public static function canPass(array $round, int $seat): bool
    {
        return $round['status'] === 'playing'
            && $round['currentSeat'] === $seat
            && self::legalOptions($round, $seat) === [];
    }

    public static function orient(array $tile, string $side, ?int $leftEnd, ?int $rightEnd, bool $firstTile): array
    {
        if ($firstTile) return ['oriented' => [$tile['a'], $tile['b']], 'newEnd' => $tile['a']];
        if ($side === 'left') {
            if ($tile['a'] === $leftEnd) return ['oriented' => [$tile['b'], $tile['a']], 'newEnd' => $tile['b']];
            return ['oriented' => [$tile['a'], $tile['b']], 'newEnd' => $tile['a']];
        }
        if ($tile['a'] === $rightEnd) return ['oriented' => [$tile['a'], $tile['b']], 'newEnd' => $tile['b']];
        return ['oriented' => [$tile['b'], $tile['a']], 'newEnd' => $tile['a']];
    }
}
