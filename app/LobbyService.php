<?php
declare(strict_types=1);

final class LobbyService
{
    public static function register(array &$state, string $id, string $name): array
    {
        $state['players'][$id] = array_merge($state['players'][$id] ?? [], [
            'id' => $id,
            'name' => $name,
            'createdAt' => $state['players'][$id]['createdAt'] ?? time(),
            'lastSeen' => time(),
            'stats' => $state['players'][$id]['stats'] ?? ['matches' => 0, 'wins' => 0, 'losses' => 0, 'draws' => 0, 'points' => 0],
        ]);
        self::refreshRanking($state);
        return self::publicPlayer($state['players'][$id]);
    }

    public static function openLobby(array &$state, string $playerId): void
    {
        self::requirePlayer($state, $playerId);
        if (self::activeRoom($state, $playerId)) throw new DomainException('Finalize ou saia da sala atual antes de abrir outra.');
        $state['players'][$playerId]['screen'] = 'lobby';
        $state['players'][$playerId]['lastSeen'] = time();
    }

    public static function openHome(array &$state, string $playerId): void
    {
        self::requirePlayer($state, $playerId);
        if (self::activeRoom($state, $playerId)) throw new DomainException('Saia da sala atual antes de voltar ao início.');
        $state['players'][$playerId]['screen'] = 'home';
    }

    public static function startSolo(array &$state, string $playerId, int $targetScore): array
    {
        self::requireFreePlayer($state, $playerId);
        $targetScore = self::targetScore($targetScore);
        $member = ['id' => $playerId, 'name' => $state['players'][$playerId]['name']];
        $room = GameService::create([$member], 'solo', $targetScore, 1);
        $state['rooms'][$room['id']] = $room;
        $state['players'][$playerId]['screen'] = 'game';
        GameService::advance($state['rooms'][$room['id']], $state);
        return ['roomId' => $room['id']];
    }

    public static function createPublicRoom(array &$state, string $playerId, int $targetScore): array
    {
        self::requireFreePlayer($state, $playerId);
        $targetScore = self::targetScore($targetScore);
        $roomId = bin2hex(random_bytes(10));
        $member = ['id' => $playerId, 'name' => $state['players'][$playerId]['name']];
        $state['rooms'][$roomId] = [
            'id' => $roomId,
            'mode' => 'multi',
            'status' => 'waiting',
            'ownerId' => $playerId,
            'humanMembers' => [$member],
            'botCount' => 3,
            'botTeams' => [1, 0, 1],
            'targetHumans' => 4,
            'targetScore' => $targetScore,
            'score' => [0, 0],
            'players' => [],
            'round' => null,
            'createdAt' => time(),
            'nextRoundAt' => null,
            'winnerTeam' => null,
            'finishedAt' => null,
            'isPublic' => true,
        ];
        $state['players'][$playerId]['screen'] = 'waiting';
        return ['roomId' => $roomId];
    }

    public static function joinPublicRoom(array &$state, string $playerId, string $roomId): void
    {
        self::requireFreePlayer($state, $playerId);
        $room = $state['rooms'][$roomId] ?? null;
        if (!$room || ($room['isPublic'] ?? false) !== true || $room['status'] !== 'waiting') {
            throw new DomainException('Essa sala não está mais disponível.');
        }
        if (count($room['humanMembers']) >= (int)$room['targetHumans']) throw new DomainException('Essa sala já está completa.');
        $room['humanMembers'][] = ['id' => $playerId, 'name' => $state['players'][$playerId]['name']];
        $room['botCount'] = max(0, min((int)($room['botCount'] ?? 3), 4 - count($room['humanMembers'])));
        $room['botTeams'] = array_slice(array_values($room['botTeams'] ?? []), 0, $room['botCount']);
        while (count($room['botTeams']) < $room['botCount']) $room['botTeams'][] = ((count($room['humanMembers']) + count($room['botTeams'])) % 2);
        $state['rooms'][$roomId] = $room;
        $state['players'][$playerId]['screen'] = 'waiting';
    }

    public static function setRoomTeam(array &$state, string $playerId, int $team, string $memberId = '', ?int $botIndex = null): void
    {
        $room = self::activeRoom($state, $playerId);
        if (!$room || $room['status'] !== 'waiting' || !($room['isPublic'] ?? false) || !in_array($team, [0, 1], true)) throw new DomainException('Não foi possível alterar a equipe.');
        if ($botIndex !== null) {
            if ($room['ownerId'] !== $playerId || $botIndex < 0 || $botIndex >= (int)($room['botCount'] ?? 0)) throw new DomainException('Somente o criador pode escolher a equipe dos bots.');
        $botTeams = array_values($room['botTeams'] ?? []);
        while (count($botTeams) < (int)$room['botCount']) $botTeams[] = ((count($room['humanMembers']) + count($botTeams)) % 2);
        $botTeams[$botIndex] = $team;
        $state['rooms'][$room['id']]['botTeams'] = $botTeams;
            return;
        }
        $memberId = $memberId !== '' ? $memberId : $playerId;
        if ($memberId !== $playerId && $room['ownerId'] !== $playerId) throw new DomainException('Somente o criador pode alterar a equipe de outro jogador.');
        $found = false;
        foreach ($room['humanMembers'] as $member) if ($member['id'] === $memberId) $found = true;
        if (!$found) throw new DomainException('Jogador não está nesta sala.');
        $teamSize = count(array_filter($room['humanMembers'], static fn(array $member): bool => $member['id'] !== $memberId && (int)($member['team'] ?? 0) === $team));
        if ($room['ownerId'] !== $playerId && $teamSize >= 2) throw new DomainException('Cada equipe pode ter no máximo dois jogadores.');
        foreach ($state['rooms'][$room['id']]['humanMembers'] as &$member) if ($member['id'] === $memberId) $member['team'] = $team;
        unset($member);
    }

    public static function setRoomBots(array &$state, string $playerId, int $count): void
    {
        $room = self::activeRoom($state, $playerId);
        if (!$room || $room['status'] !== 'waiting' || !($room['isPublic'] ?? false) || $room['ownerId'] !== $playerId) throw new DomainException('Somente o criador pode ajustar os bots.');
        if ($count < 0 || $count > 4 - count($room['humanMembers'])) throw new DomainException('Quantidade de bots inválida.');
        $state['rooms'][$room['id']]['botCount'] = $count;
        $teams = array_values($room['botTeams'] ?? []);
        while (count($teams) < $count) $teams[] = ((count($room['humanMembers']) + count($teams)) % 2);
        $state['rooms'][$room['id']]['botTeams'] = array_slice($teams, 0, $count);
    }

    public static function joinOpenRoom(array &$state, string $playerId, string $roomId): void
    {
        self::requireFreePlayer($state, $playerId);
        $room = $state['rooms'][$roomId] ?? null;
        if (!$room || !in_array($room['status'], ['playing', 'intermission'], true)) {
            throw new DomainException('Essa partida nÃ£o estÃ¡ mais aberta.');
        }
        $seat = null;
        foreach ($room['players'] as $index => $participant) {
            if (($participant['type'] ?? '') === 'bot') { $seat = $index; break; }
        }
        if ($seat === null) throw new DomainException('NÃ£o hÃ¡ mais bots para substituir nesta partida.');
        $member = ['id' => $playerId, 'name' => $state['players'][$playerId]['name']];
        $state['rooms'][$roomId]['players'][$seat] = ['id' => $playerId, 'name' => $member['name'], 'type' => 'human'];
        $state['rooms'][$roomId]['humanMembers'][] = $member;
        if ((int)$room['round']['currentSeat'] === $seat) {
            unset($state['rooms'][$roomId]['botTurnSeat'], $state['rooms'][$roomId]['botTurnAt']);
        }
        $state['players'][$playerId]['screen'] = 'game';
    }

    public static function invite(array &$state, string $fromId, string $toId, int $targetHumans, int $targetScore): array
    {
        self::requirePlayer($state, $fromId);
        self::requirePlayer($state, $toId);
        if ($fromId === $toId) throw new DomainException('Escolha outro jogador para convidar.');
        if (!in_array($targetHumans, [2, 3, 4], true)) throw new DomainException('A sala pode ter 2, 3 ou 4 jogadores humanos.');
        $targetScore = self::targetScore($targetScore);
        $room = self::activeRoom($state, $fromId);
        if ($room && $room['status'] !== 'waiting') throw new DomainException('A partida já começou.');
        if (!$room) self::requireFreePlayer($state, $fromId);
        if ($room && (int)$room['targetHumans'] !== $targetHumans) {
            throw new DomainException('O número de jogadores desta sala já foi escolhido.');
        }
        if ($room && count($room['humanMembers']) >= $targetHumans) throw new DomainException('A sala já está completa.');
        if (self::activeRoom($state, $toId)) throw new DomainException('Esse jogador já está em uma sala.');
        if (time() - (int)($state['players'][$toId]['lastSeen'] ?? 0) > 18) throw new DomainException('Esse jogador não está mais online.');
        foreach ($state['invites'] as $invite) {
            if (($invite['status'] ?? '') === 'pending' && $invite['fromId'] === $fromId && $invite['toId'] === $toId && (int)$invite['createdAt'] + 180 > time()) {
                throw new DomainException('Você já enviou um convite pendente para esse jogador.');
            }
        }
        $inviteId = bin2hex(random_bytes(10));
        $state['invites'][$inviteId] = [
            'id' => $inviteId,
            'fromId' => $fromId,
            'toId' => $toId,
            'roomId' => $room['id'] ?? null,
            'targetHumans' => $targetHumans,
            'targetScore' => $room['targetScore'] ?? $targetScore,
            'createdAt' => time(),
            'status' => 'pending',
        ];
        $state['players'][$fromId]['lastSeen'] = time();
        return ['inviteId' => $inviteId];
    }

    public static function answerInvite(array &$state, string $playerId, string $inviteId, bool $accept): array
    {
        self::requireFreePlayer($state, $playerId);
        $invite = $state['invites'][$inviteId] ?? null;
        if (!$invite || $invite['toId'] !== $playerId || $invite['status'] !== 'pending') {
            throw new DomainException('Esse convite não está mais disponível.');
        }
        if ((int)$invite['createdAt'] + 180 < time()) {
            $state['invites'][$inviteId]['status'] = 'expired';
            throw new DomainException('O convite expirou.');
        }
        if (!$accept) {
            $state['invites'][$inviteId]['status'] = 'declined';
            return ['accepted' => false];
        }

        $from = $state['players'][$invite['fromId']] ?? null;
        if (!$from) throw new DomainException('Quem enviou o convite não está mais disponível.');
        $member = ['id' => $playerId, 'name' => $state['players'][$playerId]['name']];
        if ($invite['roomId'] === null) {
            if (self::activeRoom($state, $invite['fromId'])) throw new DomainException('A outra pessoa já entrou em uma sala.');
            $owner = ['id' => $invite['fromId'], 'name' => $from['name']];
            $members = [$owner, $member];
            $roomId = bin2hex(random_bytes(10));
            $room = [
                'id' => $roomId,
                'mode' => 'multi',
                'status' => 'waiting',
                'ownerId' => $invite['fromId'],
                'humanMembers' => $members,
                'targetHumans' => (int)$invite['targetHumans'],
                'targetScore' => (int)$invite['targetScore'],
                'score' => [0, 0],
                'players' => [],
                'round' => null,
                'createdAt' => time(),
                'nextRoundAt' => null,
                'winnerTeam' => null,
                'finishedAt' => null,
            ];
            $state['rooms'][$roomId] = $room;
            $state['invites'][$inviteId]['roomId'] = $roomId;
            foreach ($state['invites'] as &$pending) {
                if (($pending['status'] ?? '') === 'pending' && $pending['fromId'] === $invite['fromId'] && $pending['roomId'] === null && (int)$pending['targetHumans'] === (int)$invite['targetHumans']) {
                    $pending['roomId'] = $roomId;
                }
            }
            unset($pending);
        } else {
            $roomId = $invite['roomId'];
            $room = $state['rooms'][$roomId] ?? null;
            if (!$room || $room['status'] !== 'waiting') throw new DomainException('A sala já foi iniciada ou encerrada.');
            if (count($room['humanMembers']) >= (int)$room['targetHumans']) throw new DomainException('A sala já está completa.');
            $room['humanMembers'][] = $member;
            $state['rooms'][$roomId] = $room;
        }
        $state['invites'][$inviteId]['status'] = 'accepted';
        $state['players'][$playerId]['screen'] = 'waiting';
        $state['players'][$invite['fromId']]['screen'] = 'waiting';
        $room = $state['rooms'][$roomId];
        if (count($room['humanMembers']) >= (int)$room['targetHumans'] && !($room['isPublic'] ?? false)) {
            GameService::begin($state['rooms'][$roomId]);
            foreach ($room['humanMembers'] as $roomMember) $state['players'][$roomMember['id']]['screen'] = 'game';
            foreach ($state['invites'] as &$pending) {
                if (($pending['status'] ?? '') === 'pending' && ($pending['roomId'] ?? null) === $roomId) $pending['status'] = 'cancelled';
            }
            unset($pending);
            GameService::advance($state['rooms'][$roomId], $state);
        }
        return ['accepted' => true, 'roomId' => $roomId];
    }

    public static function startWaitingRoom(array &$state, string $playerId): void
    {
        $room = self::activeRoom($state, $playerId);
        if (!$room || $room['status'] !== 'waiting' || !self::isMember($room, $playerId)) throw new DomainException('Você não tem uma sala aguardando início.');
        if (($room['isPublic'] ?? false) && $room['ownerId'] !== $playerId) throw new DomainException('Somente quem criou a sala pode iniciar a partida.');
        if (count($room['humanMembers']) < 1) throw new DomainException('É necessário pelo menos um jogador para iniciar.');
        $room['botCount'] = 4 - count($room['humanMembers']);
        $botTeams = array_values($room['botTeams'] ?? []);
        while (count($botTeams) < $room['botCount']) $botTeams[] = ((count($room['humanMembers']) + count($botTeams)) % 2);
        $room['botTeams'] = array_slice($botTeams, 0, $room['botCount']);
        $state['rooms'][$room['id']]['botCount'] = $room['botCount'];
        $state['rooms'][$room['id']]['botTeams'] = $room['botTeams'];
        GameService::begin($state['rooms'][$room['id']]);
        foreach ($room['humanMembers'] as $member) $state['players'][$member['id']]['screen'] = 'game';
        foreach ($state['invites'] as &$invite) {
            if (($invite['status'] ?? '') === 'pending' && ($invite['roomId'] ?? null) === $room['id']) $invite['status'] = 'cancelled';
        }
        unset($invite);
        GameService::advance($state['rooms'][$room['id']], $state);
    }

    public static function play(array &$state, string $playerId, string $tileKey, string $side): void
    {
        $room = self::activeRoom($state, $playerId);
        if (!$room || $room['status'] !== 'playing') throw new DomainException('Não há uma partida em andamento.');
        $seat = self::humanSeat($room, $playerId);
        if ($seat === null) throw new DomainException('Esse assento não pertence à sua sessão.');
        if ($room['round']['currentSeat'] !== $seat) throw new DomainException('Ainda não é a sua vez.');
        GameService::humanPlay($state['rooms'][$room['id']], $seat, $tileKey, $side, $state);
    }

    public static function pass(array &$state, string $playerId): void
    {
        $room = self::activeRoom($state, $playerId);
        if (!$room || $room['status'] !== 'playing') throw new DomainException('Não há uma partida em andamento.');
        $seat = self::humanSeat($room, $playerId);
        if ($seat === null || $room['round']['currentSeat'] !== $seat) throw new DomainException('Ainda não é a sua vez.');
        GameService::humanPass($state['rooms'][$room['id']], $seat, $state);
    }

    public static function dismissRoom(array &$state, string $playerId): void
    {
        $room = self::activeRoom($state, $playerId);
        if (!$room) return;
        if ($room['status'] !== 'finished' && $room['status'] !== 'waiting') throw new DomainException('A partida precisa terminar antes de voltar ao lobby.');
        if ($room['status'] === 'waiting') {
            $state['rooms'][$room['id']]['humanMembers'] = array_values(array_filter(
                $room['humanMembers'], static fn(array $member): bool => $member['id'] !== $playerId
            ));
            foreach ($state['invites'] as &$invite) {
                if (($invite['status'] ?? '') === 'pending' && ($invite['roomId'] ?? null) === $room['id']) $invite['status'] = 'cancelled';
            }
            unset($invite);
            if (!$state['rooms'][$room['id']]['humanMembers']) unset($state['rooms'][$room['id']]);
            elseif ($room['ownerId'] === $playerId) $state['rooms'][$room['id']]['ownerId'] = $state['rooms'][$room['id']]['humanMembers'][0]['id'];
        } else {
            $state['rooms'][$room['id']]['closedFor'] ??= [];
            $state['rooms'][$room['id']]['closedFor'][] = $playerId;
        }
        $state['players'][$playerId]['screen'] = 'lobby';
    }

    public static function abandonRoom(array &$state, string $playerId): void
    {
        $room = self::activeRoom($state, $playerId);
        if (!$room || !in_array($room['status'], ['playing', 'intermission'], true)) {
            throw new DomainException('NÃ£o hÃ¡ uma partida ativa para abandonar.');
        }
        $seat = self::humanSeat($room, $playerId);
        if ($seat === null) throw new DomainException('Esse assento nÃ£o pertence Ã  sua sessÃ£o.');
        $roomId = $room['id'];
        $state['rooms'][$roomId]['status'] = 'finished';
        $state['rooms'][$roomId]['winnerTeam'] = 1 - ($seat % 2);
        $state['rooms'][$roomId]['endReason'] = $room['ownerId'] === $playerId ? 'creator_left' : 'player_left';
        $state['rooms'][$roomId]['endedBy'] = $state['players'][$playerId]['name'] ?? 'Jogador';
        $state['rooms'][$roomId]['finishedAt'] = time();
        $activeRound = $state['rooms'][$roomId]['round'] ?? null;
        if ($activeRound) {
            $state['rooms'][$roomId]['replayRounds'][$activeRound['number']] = ['number' => $activeRound['number'], 'events' => $activeRound['events'] ?? []];
        }
        $state['rooms'][$roomId]['closedFor'] ??= [];
        $state['rooms'][$roomId]['closedFor'][] = $playerId;
        unset($state['rooms'][$roomId]['botTurnSeat'], $state['rooms'][$roomId]['botTurnAt']);
        unset($state['rooms'][$roomId]['voiceCall']);
        RankingService::recordMatch($state, $state['rooms'][$roomId]);
        $state['players'][$playerId]['screen'] = 'home';
    }

    public static function startVoiceCall(array &$state, string $playerId): void
    {
        $room = self::activeRoom($state, $playerId);
        if (!$room || !in_array($room['status'], ['playing', 'intermission'], true)) {
            throw new DomainException('Entre em uma partida para ligar para a mesa.');
        }
        if (count($room['humanMembers']) < 2) {
            throw new DomainException('A chamada precisa de pelo menos duas pessoas na mesa.');
        }
        self::pruneVoiceCall($state['rooms'][$room['id']]);
        if (isset($state['rooms'][$room['id']]['voiceCall'])) {
            self::joinVoiceCall($state, $playerId);
            return;
        }
        $name = $state['players'][$playerId]['name'];
        $state['rooms'][$room['id']]['voiceCall'] = [
            'id' => bin2hex(random_bytes(10)),
            'startedBy' => $playerId,
            'startedByName' => $name,
            'startedAt' => time(),
            'participants' => [$playerId => ['name' => $name, 'lastSeen' => time(), 'connectionId' => bin2hex(random_bytes(8))]],
            'nextSeq' => 0,
            'messages' => [],
        ];
    }

    public static function joinVoiceCall(array &$state, string $playerId): void
    {
        $room = self::activeRoom($state, $playerId);
        if (!$room || !in_array($room['status'], ['playing', 'intermission'], true) || !self::isMember($room, $playerId)) {
            throw new DomainException('Você não está em uma mesa com chamada ativa.');
        }
        self::pruneVoiceCall($state['rooms'][$room['id']]);
        if (!isset($state['rooms'][$room['id']]['voiceCall'])) {
            throw new DomainException('A chamada já terminou.');
        }
        $call = &$state['rooms'][$room['id']]['voiceCall'];
        $call['participants'][$playerId] = [
            'name' => $state['players'][$playerId]['name'],
            'lastSeen' => time(),
            'connectionId' => bin2hex(random_bytes(8)),
        ];
        unset($call);
    }

    public static function leaveVoiceCall(array &$state, string $playerId): void
    {
        $room = self::activeRoom($state, $playerId);
        if (!$room || !isset($state['rooms'][$room['id']]['voiceCall'])) return;
        unset($state['rooms'][$room['id']]['voiceCall']['participants'][$playerId]);
        if (!$state['rooms'][$room['id']]['voiceCall']['participants']) {
            unset($state['rooms'][$room['id']]['voiceCall']);
        }
    }

    public static function sendVoiceSignal(array &$state, string $playerId, string $toId, string $type, array $data, string $callId, string $fromConnection, string $toConnection): void
    {
        $room = self::activeRoom($state, $playerId);
        if (!$room || !isset($state['rooms'][$room['id']]['voiceCall'])) return;
        if (!in_array($type, ['offer', 'answer', 'candidate'], true)) {
            throw new DomainException('Tipo de sinal da chamada inválido.');
        }
        $encoded = json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        if ($encoded === false || strlen($encoded) > 24000) {
            throw new DomainException('O sinal da chamada é muito grande.');
        }
        $call = &$state['rooms'][$room['id']]['voiceCall'];
        if ($call['id'] !== $callId || $toId === $playerId
            || !isset($call['participants'][$playerId], $call['participants'][$toId])
            || ($call['participants'][$playerId]['connectionId'] ?? '') !== $fromConnection
            || ($call['participants'][$toId]['connectionId'] ?? '') !== $toConnection) return;
        $seq = (int)($call['nextSeq'] ?? 0) + 1;
        $call['nextSeq'] = $seq;
        $call['messages'][] = [
            'seq' => $seq,
            'fromId' => $playerId,
            'toId' => $toId,
            'fromConnection' => $fromConnection,
            'toConnection' => $toConnection,
            'type' => $type,
            'data' => $data,
            'createdAt' => time(),
        ];
        if (count($call['messages']) > 120) $call['messages'] = array_slice($call['messages'], -120);
        unset($call);
    }

    public static function pruneStaleWaitingMembers(array &$state): void
    {
        $cutoff = time() - 45;
        foreach ($state['rooms'] as $roomId => &$room) {
            if (($room['status'] ?? '') !== 'waiting') continue;
            $previous = $room['humanMembers'] ?? [];
            $room['humanMembers'] = array_values(array_filter($previous, static function (array $member) use ($state, $cutoff): bool {
                $player = $state['players'][$member['id'] ?? ''] ?? null;
                return $player && (int)($player['lastSeen'] ?? 0) >= $cutoff;
            }));
            $removed = count($previous) !== count($room['humanMembers']);
            if (!$removed) continue;
            foreach ($previous as $member) {
                $id = $member['id'] ?? '';
                if ($id !== '' && !array_filter($room['humanMembers'], static fn(array $active): bool => ($active['id'] ?? '') === $id)
                    && isset($state['players'][$id])) $state['players'][$id]['screen'] = 'home';
            }
            if (!$room['humanMembers']) {
                unset($state['rooms'][$roomId]);
                foreach ($state['invites'] as &$invite) {
                    if (($invite['status'] ?? '') === 'pending' && ($invite['roomId'] ?? null) === $roomId) $invite['status'] = 'cancelled';
                }
                unset($invite);
                continue;
            }
            $ownerPresent = array_filter($room['humanMembers'], static fn(array $member): bool => ($member['id'] ?? '') === ($room['ownerId'] ?? ''));
            if (!$ownerPresent) $room['ownerId'] = $room['humanMembers'][0]['id'];
        }
        unset($room);
    }

    public static function currentState(array &$state, string $playerId, ?int $voiceCursor = null): array
    {
        self::requirePlayer($state, $playerId);
        if (time() - (int)($state['players'][$playerId]['lastSeen'] ?? 0) >= 5) {
            $state['players'][$playerId]['lastSeen'] = time();
        }
        self::pruneStaleWaitingMembers($state);
        foreach ($state['invites'] as &$invite) {
            if (($invite['status'] ?? '') === 'pending' && (int)$invite['createdAt'] + 180 < time()) $invite['status'] = 'expired';
        }
        unset($invite);
        foreach ($state['rooms'] as &$room) {
            if (($room['isPublic'] ?? false) && $room['status'] === 'waiting') $room['targetHumans'] = 4;
            self::pruneVoiceCall($room);
            if (in_array($room['status'], ['playing', 'intermission'], true)) GameService::advance($room, $state);
            self::pruneVoiceCall($room);
        }
        unset($room);

        $room = self::activeRoom($state, $playerId);
        if ($room && isset($state['rooms'][$room['id']]['voiceCall']['participants'][$playerId])) {
            $state['rooms'][$room['id']]['voiceCall']['participants'][$playerId]['lastSeen'] = time();
            $room = $state['rooms'][$room['id']];
        }
        $openRooms = self::listOpenRooms($state);
        $publicRooms = self::listPublicRooms($state);
        foreach ($state['invites'] as &$pending) {
            if (($pending['status'] ?? '') !== 'pending' || !$room) continue;
            if ($pending['toId'] === $playerId || ($pending['fromId'] === $playerId && ($pending['roomId'] ?? null) !== $room['id'])) {
                $pending['status'] = 'cancelled';
            }
        }
        unset($pending);
        $incoming = [];
        $outgoing = [];
        foreach ($state['invites'] as $invite) {
            if (($invite['status'] ?? '') !== 'pending' || (int)$invite['createdAt'] + 180 < time()) continue;
            if ($invite['toId'] === $playerId) {
                $sender = $state['players'][$invite['fromId']] ?? null;
                $incoming[] = ['id' => $invite['id'], 'fromName' => $sender['name'] ?? 'Jogador', 'targetHumans' => $invite['targetHumans'], 'createdAt' => $invite['createdAt']];
            }
            if ($invite['fromId'] === $playerId) {
                $target = $state['players'][$invite['toId']] ?? null;
                $outgoing[] = ['id' => $invite['id'], 'toName' => $target['name'] ?? 'Jogador', 'status' => 'pending'];
            }
        }

        $unavailable = [];
        $pendingTargets = [];
        foreach ($state['invites'] as $pending) {
            if (($pending['status'] ?? '') === 'pending' && $pending['fromId'] === $playerId && (int)$pending['createdAt'] + 180 > time()) {
                $pendingTargets[$pending['toId']] = true;
            }
        }
        foreach ($state['rooms'] as $candidate) {
            if (!in_array($candidate['status'], ['waiting', 'playing', 'intermission', 'finished'], true)) continue;
            foreach ($candidate['humanMembers'] as $member) {
                if (($candidate['status'] !== 'finished' || !in_array($member['id'], $candidate['closedFor'] ?? [], true))) $unavailable[$member['id']] = true;
            }
        }
        $available = [];
        foreach ($state['players'] as $id => $player) {
            if ($id === $playerId || isset($unavailable[$id]) || isset($pendingTargets[$id]) || time() - (int)($player['lastSeen'] ?? 0) > 18) continue;
            $available[] = ['id' => $id, 'name' => $player['name'], 'stats' => $player['stats']];
        }
        usort($available, static fn(array $a, array $b): int => strcasecmp($a['name'], $b['name']));

        return [
            'player' => self::publicPlayer($state['players'][$playerId]),
            'screen' => $room ? ($room['status'] === 'waiting' ? 'waiting' : ($room['status'] === 'finished' ? 'finished' : 'game')) : ($state['players'][$playerId]['screen'] ?? 'home'),
            'room' => $room ? self::publicRoom($room, $playerId, $state, $voiceCursor) : null,
            'availablePlayers' => $available,
            'openRooms' => $openRooms,
            'publicRooms' => $publicRooms,
            'incomingInvites' => $incoming,
            'outgoingInvites' => $outgoing,
            'ranking' => array_slice($state['ranking'], 0, 10),
            'recentResults' => array_slice($state['results'], 0, 8),
        ];
    }

    public static function listOpenRooms(array $state): array
    {
        $openRooms = [];
        foreach ($state['rooms'] as $candidate) {
            if (!in_array($candidate['status'], ['playing', 'intermission'], true)) continue;
            $botSeats = array_filter($candidate['players'], static fn(array $participant): bool => ($participant['type'] ?? '') === 'bot');
            if (!$botSeats) continue;
            $onlinePlayers = [];
            foreach ($candidate['players'] as $participant) {
                if (($participant['type'] ?? '') !== 'human') continue;
                $person = $state['players'][$participant['id'] ?? ''] ?? null;
                if ($person && time() - (int)($person['lastSeen'] ?? 0) <= 18) {
                    $onlinePlayers[] = $person['name'] ?? $participant['name'];
                }
            }
            if (!$onlinePlayers) continue;
            $openRooms[] = [
                'id' => $candidate['id'],
                'players' => array_map(static fn(array $participant): string => $participant['name'], $candidate['players']),
                'onlinePlayers' => $onlinePlayers,
                'openSeats' => count($botSeats),
                'score' => $candidate['score'],
                'targetScore' => $candidate['targetScore'],
                'roundNumber' => $candidate['round']['number'],
            ];
        }
        usort($openRooms, static fn(array $a, array $b): int => strcmp($a['id'], $b['id']));
        return $openRooms;
    }

    public static function listPublicRooms(array $state): array
    {
        $rooms = [];
        foreach ($state['rooms'] as $candidate) {
            if (($candidate['isPublic'] ?? false) !== true || $candidate['status'] !== 'waiting') continue;
            $members = [];
            foreach ($candidate['humanMembers'] as $member) {
                $person = $state['players'][$member['id']] ?? null;
                if ($person && time() - (int)($person['lastSeen'] ?? 0) <= 18) $members[] = $person['name'] ?? $member['name'];
            }
            $targetHumans = (int)($candidate['targetHumans'] ?? 3);
            if (!$members || count($candidate['humanMembers']) >= $targetHumans) continue;
            $owner = $state['players'][$candidate['ownerId']] ?? null;
            if (!$owner || time() - (int)($owner['lastSeen'] ?? 0) > 18) continue;
            $rooms[] = [
                'id' => $candidate['id'],
                'players' => $members,
                'playerCount' => count($candidate['humanMembers']),
                'openSeats' => max(0, $targetHumans - count($candidate['humanMembers'])),
                'targetHumans' => $targetHumans,
                'targetScore' => $candidate['targetScore'],
            ];
        }
        usort($rooms, static fn(array $a, array $b): int => strcmp($a['id'], $b['id']));
        return $rooms;
    }

    private static function publicRoom(array $room, string $playerId, array $state, ?int $voiceCursor): array
    {
        $seats = [];
        $meSeat = self::humanSeat($room, $playerId);
        $currentSeat = (int)($room['round']['currentSeat'] ?? -1);
        $thinkingSeat = $room['status'] === 'playing'
            && (int)($room['botTurnSeat'] ?? -2) === $currentSeat
            && isset($room['botTurnAt']) ? $currentSeat : null;
        $thinkDeadline = $thinkingSeat === null ? null : (int)round((float)$room['botTurnAt'] * 1000);
        foreach ($room['players'] as $seat => $player) {
            $person = $player['type'] === 'human' ? ($state['players'][$player['id']] ?? null) : null;
            $seats[] = [
                'seat' => $seat,
                'name' => $person['name'] ?? $player['name'],
                'type' => $player['type'],
                'team' => $seat % 2,
                'online' => $player['type'] === 'bot' || ($person && time() - (int)($person['lastSeen'] ?? 0) <= 18),
                'handCount' => $room['round']['hands'][$seat] ? count($room['round']['hands'][$seat]) : 0,
                'isYou' => $player['type'] === 'human' && $player['id'] === $playerId,
                'isTurn' => $room['status'] === 'playing' && $room['round']['currentSeat'] === $seat,
                'isThinking' => $seat === $thinkingSeat,
                'thinkDeadline' => $seat === $thinkingSeat ? $thinkDeadline : null,
                'turnDeadline' => $seat === $currentSeat && $room['status'] === 'playing' && isset($room['botTurnAt']) ? (int)round((float)$room['botTurnAt'] * 1000) : null,
            ];
        }
        if ($room['status'] === 'waiting') {
            $seats = [];
            foreach (array_values($room['humanMembers']) as $seat => $member) {
                $person = $member ? ($state['players'][$member['id']] ?? null) : null;
                $seats[] = [
                    'seat' => $seat,
                    'name' => $member['name'],
                    'playerId' => $member['id'],
                    'playerId' => $member['id'],
                    'type' => 'human',
                    'team' => (int)($member['team'] ?? ($seat % 2)),
                    'online' => $member && $person ? time() - (int)($person['lastSeen'] ?? 0) <= 18 : false,
                    'handCount' => 0,
                    'isYou' => $member && $member['id'] === $playerId,
                    'isTurn' => false,
                ];
            }
        }
        $public = [
            'id' => $room['id'], 'mode' => $room['mode'], 'status' => $room['status'],
            'score' => $room['score'], 'targetScore' => $room['targetScore'],
            'targetHumans' => $room['targetHumans'], 'humanCount' => count($room['humanMembers']),
            'ownerId' => $room['ownerId'], 'seats' => $seats, 'mySeat' => $meSeat,
            'winnerTeam' => $room['winnerTeam'], 'finishedAt' => $room['finishedAt'],
            'matchFinishedAt' => $room['finishedAt'] ?? null,
            'voice' => self::publicVoice($room, $playerId, $voiceCursor),
        ];
        if ($room['status'] === 'waiting') {
            $public['canStartWithBots'] = count($room['humanMembers']) >= 2 && (int)($room['botCount'] ?? (4 - count($room['humanMembers']))) === 4 - count($room['humanMembers']);
            $public['openSeats'] = max(0, (int)$room['targetHumans'] - count($room['humanMembers']));
            $public['botCount'] = (int)($room['botCount'] ?? 4 - count($room['humanMembers']));
            $botTeams = array_values($room['botTeams'] ?? []);
            for ($index = count($botTeams); $index < $public['botCount']; $index++) $botTeams[] = ((count($room['humanMembers']) + $index) % 2);
            $public['botTeams'] = array_slice($botTeams, 0, $public['botCount']);
            $public['myTeam'] = (int)($room['humanMembers'][$meSeat]['team'] ?? ($meSeat % 2));
            return $public;
        }
        $round = $room['round'];
        $public['anchorTileKey'] = $round['anchorTileKey'] ?? $round['openingTileKey'] ?? ($round['board'][0]['tile']['key'] ?? null);
        $myTurn = $meSeat !== null && $round['currentSeat'] === $meSeat && $room['status'] === 'playing';
        $legal = $myTurn ? DominoRules::legalOptions($round, $meSeat) : [];
        $public['roundNumber'] = $round['number'];
        $public['doubleTwelve'] = !empty($round['doubleTwelve']);
        $public['currentSeat'] = $round['currentSeat'];
        $public['leftEnd'] = $round['leftEnd'];
        $public['rightEnd'] = $round['rightEnd'];
        $public['dormeCount'] = count($round['dorme']);
        $public['ownHand'] = $meSeat === null ? [] : $round['hands'][$meSeat];
        $public['legalOptions'] = $legal;
        $public['canPass'] = $myTurn && !$legal;
        $public['board'] = array_map(static fn(array $entry): array => [
            'tile' => $entry['tile'], 'oriented' => $entry['oriented'], 'side' => $entry['side'],
            'seat' => $entry['seat'], 'name' => $room['players'][$entry['seat']]['name'],
        ], $round['board']);
        $public['events'] = array_map(static function (array $event, int $eventIndex) use ($room): array {
            if (($event['type'] ?? '') === 'play') {
                $publicEvent = ['id' => $eventIndex, 'type' => 'play', 'seat' => $event['seat'], 'name' => $room['players'][$event['seat']]['name'], 'tile' => $event['tile'], 'side' => $event['side']];
                if (($room['players'][$event['seat']]['type'] ?? '') === 'bot' && is_string($event['strategy'] ?? null)) {
                    $publicEvent['strategy'] = $event['strategy'];
                }
                return $publicEvent;
            }
            if (($event['type'] ?? '') === 'pass') return ['id' => $eventIndex, 'type' => 'pass', 'seat' => $event['seat'], 'name' => $room['players'][$event['seat']]['name']];
            return ['id' => $eventIndex, 'type' => 'round_end', 'result' => $event['result']];
        }, array_slice($round['events'], -10, null, true), array_keys(array_slice($round['events'], -10, null, true)));
        $public['roundResult'] = $round['roundResult'];
        if (in_array($room['status'], ['intermission', 'finished'], true)) {
            $public['revealedDorme'] = array_values($round['dorme']);
        }
        if ($round['roundResult'] !== null && in_array($room['status'], ['intermission', 'finished'], true)) {
            $public['revealedHands'] = array_map(static fn(array $hand): array => array_values($hand), $round['hands']);
        }
        if (($round['roundResult']['reason'] ?? null) === 'fechamento') {
            $public['revealUntil'] = (float)($room['roundEndedAt'] ?? microtime(true)) + 4.0;
        }
        $public['winnerTeam'] = $room['winnerTeam'];
        if ($room['status'] === 'intermission') {
            $public['nextRoundIn'] = max(0, $room['nextRoundAt'] - time());
            $public['shuffleAt'] = $room['nextRoundAt'] - 5;
        }
        if ($room['status'] === 'finished') {
            $public['finalScore'] = $room['score'];
            $public['endReason'] = $room['endReason'] ?? null;
            $public['endedBy'] = $room['endedBy'] ?? null;
        }
        return $public;
    }

    private static function publicVoice(array $room, string $playerId, ?int $voiceCursor): array
    {
        $call = $room['voiceCall'] ?? null;
        if (!is_array($call)) return ['call' => null, 'signals' => [], 'cursor' => null];
        $isParticipant = isset($call['participants'][$playerId]);
        $publicCall = [
            'id' => $call['id'],
            'startedByName' => $call['startedByName'],
            'participantCount' => count($call['participants']),
            'isParticipant' => $isParticipant,
            'incoming' => !$isParticipant,
            'participants' => [],
        ];
        $signals = [];
        if ($isParticipant) {
            foreach ($call['participants'] as $id => $participant) {
                $publicCall['participants'][] = [
                    'id' => $id, 'name' => $participant['name'],
                    'connectionId' => $participant['connectionId'] ?? '',
                ];
            }
            if ($voiceCursor !== null) {
                foreach ($call['messages'] ?? [] as $message) {
                    if (($message['toId'] ?? '') === $playerId && (int)$message['seq'] > $voiceCursor
                        && isset($call['participants'][$message['fromId']])
                        && ($message['fromConnection'] ?? '') === ($call['participants'][$message['fromId']]['connectionId'] ?? '')
                        && ($message['toConnection'] ?? '') === ($call['participants'][$playerId]['connectionId'] ?? '')) {
                        $signals[] = [
                            'seq' => (int)$message['seq'],
                            'fromId' => $message['fromId'],
                            'type' => $message['type'],
                            'data' => $message['data'],
                        ];
                    }
                }
            }
        }
        return [
            'call' => $publicCall,
            'signals' => $signals,
            'cursor' => $voiceCursor === null ? null : (int)($call['nextSeq'] ?? 0),
        ];
    }

    private static function pruneVoiceCall(array &$room): void
    {
        if (!isset($room['voiceCall'])) return;
        if (!in_array($room['status'] ?? '', ['playing', 'intermission'], true)) {
            unset($room['voiceCall']);
            return;
        }
        foreach ($room['voiceCall']['participants'] ?? [] as $id => $participant) {
            if (!self::isMember($room, $id) || time() - (int)($participant['lastSeen'] ?? 0) > 60) {
                unset($room['voiceCall']['participants'][$id]);
            }
        }
        if (empty($room['voiceCall']['participants'])) unset($room['voiceCall']);
    }

    private static function publicPlayer(array $player): array
    {
        return ['id' => $player['id'], 'name' => $player['name'], 'stats' => $player['stats'] ?? []];
    }

    private static function requirePlayer(array $state, string $playerId): void
    {
        if (!isset($state['players'][$playerId])) throw new DomainException('Informe seu nome para entrar.');
    }

    private static function requireFreePlayer(array $state, string $playerId): void
    {
        self::requirePlayer($state, $playerId);
        if (self::activeRoom($state, $playerId)) throw new DomainException('Você já está em uma sala.');
    }

    private static function activeRoom(array $state, string $playerId): ?array
    {
        $matches = [];
        foreach ($state['rooms'] as $room) {
            if (!in_array($room['status'], ['waiting', 'playing', 'intermission', 'finished'], true)) continue;
            if ($room['status'] === 'finished' && in_array($playerId, $room['closedFor'] ?? [], true)) continue;
            foreach ($room['humanMembers'] as $member) {
                if ($member['id'] === $playerId) $matches[] = $room;
            }
        }
        usort($matches, static fn(array $a, array $b): int => ($b['createdAt'] ?? 0) <=> ($a['createdAt'] ?? 0));
        return $matches[0] ?? null;
    }

    private static function humanSeat(array $room, string $playerId): ?int
    {
        foreach ($room['players'] as $seat => $player) {
            if ($player['type'] === 'human' && $player['id'] === $playerId) return $seat;
        }
        foreach ($room['humanMembers'] as $seat => $member) {
            if ($member['id'] === $playerId) return $seat;
        }
        return null;
    }

    private static function isMember(array $room, string $playerId): bool
    {
        foreach ($room['humanMembers'] as $member) if ($member['id'] === $playerId) return true;
        return false;
    }

    private static function targetScore(int $score): int
    {
        if ($score < 1 || $score > 30) throw new DomainException('A pontuação para vencer deve ficar entre 1 e 30.');
        return $score;
    }

    private static function refreshRanking(array &$state): void
    {
        $ranking = [];
        foreach ($state['players'] as $player) {
            $stats = $player['stats'] ?? [];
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
