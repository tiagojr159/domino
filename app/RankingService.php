<?php
declare(strict_types=1);

final class RankingService
{
    public static function recordMatch(array &$state, array &$room): void
    {
        $winner = $room['winnerTeam'] ?? null;
        $result = [
            'id' => $room['id'],
            'mode' => $room['mode'],
            'endedAt' => time(),
            'winnerTeam' => $winner,
            'score' => $room['score'],
            'replayPlayers' => $room['players'],
            'replayRounds' => array_values($room['replayRounds'] ?? []),
            'players' => [],
        ];
        foreach ($room['players'] as $seat => $participant) {
            if ($participant['type'] !== 'human') continue;
            $playerId = $participant['id'];
            $player = $state['players'][$playerId] ?? null;
            if (!$player) continue;
            $team = $seat % 2;
            if (!isset($player['stats'])) $player['stats'] = ['matches' => 0, 'wins' => 0, 'losses' => 0, 'draws' => 0, 'points' => 0];
            $player['stats']['matches']++;
            $player['stats']['points'] += $room['score'][$team];
            if ($winner === null) $player['stats']['draws']++;
            elseif ($winner === $team) $player['stats']['wins']++;
            else $player['stats']['losses']++;
            $state['players'][$playerId] = $player;
            $result['players'][] = ['id' => $playerId, 'name' => $participant['name'], 'seat' => $seat, 'team' => $team];
        }
        array_unshift($state['results'], $result);
        $state['results'] = array_slice($state['results'], 0, 500);

        $ranking = [];
        foreach ($state['players'] as $player) {
            $stats = $player['stats'] ?? ['matches' => 0, 'wins' => 0, 'losses' => 0, 'draws' => 0, 'points' => 0];
            $ranking[] = [
                'id' => $player['id'], 'name' => $player['name'],
                'matches' => (int)($stats['matches'] ?? 0), 'wins' => (int)($stats['wins'] ?? 0),
                'losses' => (int)($stats['losses'] ?? 0), 'draws' => (int)($stats['draws'] ?? 0),
                'points' => (int)($stats['points'] ?? 0),
            ];
        }
        usort($ranking, static fn(array $a, array $b): int => ($b['wins'] <=> $a['wins']) ?: ($b['points'] <=> $a['points']) ?: ($a['matches'] <=> $b['matches']) ?: strcasecmp($a['name'], $b['name']));
        $state['ranking'] = $ranking;
    }
}
