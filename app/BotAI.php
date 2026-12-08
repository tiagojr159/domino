<?php
declare(strict_types=1);

final class BotAI
{
    /** Receives a deliberately filtered view: the bot's hand and public table data only. */
    public static function choose(array $view): ?array
    {
        $seat = $view['seat'];
        $options = $view['legalOptions'];
        if (!$options) {
            return null;
        }
        $hand = $view['hand'];
        $partner = ($seat + 2) % 4;
        $partnerPasses = [];
        foreach ($view['passHistory'] as $pass) {
            if ($pass['seat'] === $partner) {
                $partnerPasses[] = [$pass['left'], $pass['right']];
            }
        }
        $partnerSignals = [];
        foreach ($view['events'] as $event) {
            if (($event['type'] ?? '') === 'play' && $event['seat'] === $partner && $event['tile']['a'] !== $event['tile']['b']) {
                $partnerSignals[] = $event['side'] === 'left' ? $event['oriented'][0] : $event['oriented'][1];
            }
        }

        $best = null;
        $bestScore = -INF;
        foreach ($options as $key => $sides) {
            $tile = null;
            foreach ($hand as $candidate) {
                if ($candidate['key'] === $key) {
                    $tile = $candidate;
                    break;
                }
            }
            if ($tile === null) {
                continue;
            }
            foreach ($sides as $side) {
                $remaining = array_values(array_filter($hand, static fn(array $other): bool => $other['key'] !== $key));
                $score = ($tile['a'] + $tile['b']) * 0.72;
                if ($tile['a'] === $tile['b']) {
                    $score += 0.8 + ($tile['a'] * 0.14);
                }
                $newLeft = $view['leftEnd'];
                $newRight = $view['rightEnd'];
                if (count($view['board']) === 0) {
                    $newLeft = $tile['a'];
                    $newRight = $tile['b'];
                } elseif ($side === 'left') {
                    $newLeft = $tile['a'] === $view['leftEnd'] ? $tile['b'] : $tile['a'];
                } else {
                    $newRight = $tile['a'] === $view['rightEnd'] ? $tile['b'] : $tile['a'];
                }
                $leftSupport = 0;
                $rightSupport = 0;
                foreach ($remaining as $other) {
                    if ($other['a'] === $newLeft || $other['b'] === $newLeft) $leftSupport++;
                    if ($other['a'] === $newRight || $other['b'] === $newRight) $rightSupport++;
                }
                $score += min($leftSupport, 3) * 0.34 + min($rightSupport, 3) * 0.34;
                foreach ($partnerPasses as [$passedLeft, $passedRight]) {
                    if ($passedLeft === $newLeft || $passedRight === $newLeft) $score -= 0.75;
                    if ($passedLeft === $newRight || $passedRight === $newRight) $score -= 0.75;
                }
                if ($partnerSignals) {
                    $signal = end($partnerSignals);
                    if ($newLeft === $signal || $newRight === $signal) $score += 0.45;
                }
                // Stable tiny variation avoids every bot making identical tie-breaks.
                $score += (hexdec(substr(hash('sha256', $key . $side . $seat), 0, 3)) % 100) / 10000;
                if ($score > $bestScore) {
                    $bestScore = $score;
                    $newEnd = $side === 'left' ? $newLeft : $newRight;
                    $support = count(array_filter($remaining, static fn(array $other): bool => $other['a'] === $newEnd || $other['b'] === $newEnd));
                    $points = $tile['a'] + $tile['b'];
                    $strategy = $support > 0
                        ? "Descartei {$points} pontos e mantive o {$newEnd} na ponta, que combina com mais {$support} " . ($support === 1 ? 'pedra' : 'pedras') . ' da minha mão.'
                        : "Descartei {$points} pontos e evitei deixar uma ponta que combine com as pedras restantes da minha mão.";
                    $best = ['tileKey' => $key, 'side' => $side, 'strategy' => $strategy];
                }
            }
        }
        return $best;
    }
}
