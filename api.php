<?php
declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: same-origin');
header('X-Frame-Options: DENY');
header("Content-Security-Policy: default-src 'none'; base-uri 'none'; frame-ancestors 'none'");

session_set_cookie_params([
    'lifetime' => 60 * 60 * 24 * 7,
    'path' => '/',
    'secure' => isset($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off',
    'httponly' => true,
    'samesite' => 'Lax',
]);
ini_set('session.use_strict_mode', '1');
ini_set('session.use_only_cookies', '1');
session_start();
if (!isset($_SESSION['domino_csrf'])) $_SESSION['domino_csrf'] = bin2hex(random_bytes(32));
require_once __DIR__ . '/app/bootstrap.php';

function domino_replay_roster(array $history, array $results): array
{
    foreach ($results as $result) {
        if (($result['id'] ?? '') !== ($history['id'] ?? '') || empty($result['players'])) continue;
        $players = [];
        for ($seat = 0; $seat < 4; $seat++) {
            $players[$seat] = ['id' => 'bot-' . $seat, 'name' => 'Bot ' . ($seat + 1), 'type' => 'bot', 'team' => $seat % 2];
        }
        foreach ($result['players'] as $participant) {
            $seat = (int)($participant['seat'] ?? -1);
            if ($seat < 0 || $seat > 3 || !is_string($participant['name'] ?? null)) continue;
            $players[$seat] = [
                'id' => (string)($participant['id'] ?? ''),
                'name' => $participant['name'],
                'type' => 'human',
                'team' => (int)($participant['team'] ?? ($seat % 2)),
            ];
        }
        $history['players'] = array_values($players);
        break;
    }
    return $history;
}

try {
    $database = domino_database();
    if ($_SERVER['REQUEST_METHOD'] === 'GET') {
        $action = $_GET['action'] ?? '';
        if ($action === 'shared_replay') {
            $token = $_GET['token'] ?? '';
            $roundNumber = filter_var($_GET['round'] ?? null, FILTER_VALIDATE_INT);
            if (!is_string($token) || !preg_match('/^[a-f0-9]{48}$/', $token) || !$roundNumber || $roundNumber < 1) domino_http_error(400, 'Link de reprise inválido.');
            $history = $database->read(static fn(array $state): ?array => $state['shared_replays'][$token] ?? null);
            if (!$history || (int)$history['round'] !== $roundNumber) domino_http_error(404, 'Essa reprise não está disponível.');
            echo json_encode(['ok' => true, 'replay' => $history['replay']], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
            exit;
        }
        if ($action !== 'bootstrap') domino_http_error(404, 'Ação não encontrada.');
        $playerId = domino_player_id();
        $data = null;
        if ($playerId) {
            $data = $database->transaction(function (array &$state) use ($playerId): array {
                if (!isset($state['players'][$playerId])) {
                    return ['player' => null, 'screen' => 'home', 'openRooms' => LobbyService::listOpenRooms($state), 'publicRooms' => LobbyService::listPublicRooms($state)];
                }
                return LobbyService::currentState($state, $playerId);
            });
            if (!$data['player']) unset($_SESSION['domino_player_id']);
        } else {
            $data = $database->transaction(static function (array &$state): array {
                LobbyService::pruneStaleWaitingMembers($state);
                return [
                    'player' => null,
                    'screen' => 'home',
                    'openRooms' => LobbyService::listOpenRooms($state),
                    'publicRooms' => LobbyService::listPublicRooms($state),
                    'recentResults' => array_slice($state['results'], 0, 8),
                ];
            });
        }
        echo json_encode(['ok' => true, 'csrf' => $_SESSION['domino_csrf'], 'state' => $data], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        exit;
    }

    if ($_SERVER['REQUEST_METHOD'] !== 'POST') domino_http_error(405, 'Método não permitido.');
    $csrf = $_SERVER['HTTP_X_CSRF_TOKEN'] ?? '';
    if (!is_string($csrf) || !hash_equals($_SESSION['domino_csrf'], $csrf)) domino_http_error(403, 'Sessão expirada. Atualize a página e tente novamente.');
    $raw = file_get_contents('php://input');
    if ($raw === false || strlen($raw) > 64000) domino_http_error(413, 'Requisição inválida.');
    $payload = json_decode($raw, true);
    if (!is_array($payload)) domino_http_error(400, 'Envie os dados em JSON válido.');
    $action = $payload['action'] ?? '';
    if (!is_string($action)) domino_http_error(400, 'Ação inválida.');
    $playerId = domino_player_id();

    // Recent match replays are public move-by-move histories and can be watched before joining.
    if ($action === 'replay') {
        $id = $payload['roomId'] ?? '';
        if (!is_string($id)) domino_http_error(400, 'Partida inválida.');
        $history = $database->read(static function (array $state) use ($id): ?array {
            $history = $state['match_history'][$id] ?? null;
            if (!$history) {
                foreach ($state['results'] as $item) {
                    if (($item['id'] ?? '') === $id && !empty($item['replayRounds'])) {
                        $history = ['id' => $id, 'players' => $item['replayPlayers'] ?? [], 'rounds' => $item['replayRounds']];
                        break;
                    }
                }
            }
            return $history;
        });
        if (!$history || empty($history['rounds'])) domino_http_error(400, 'Esta partida antiga não possui jogadas gravadas.');
        $results = $database->read(static fn(array $state): array => $state['results']);
        $history = domino_replay_roster($history, $results);
        $result = null;
        foreach ($results as $item) if (($item['id'] ?? '') === $id) { $result = $item; break; }
        echo json_encode(['ok' => true, 'state' => array_merge($history, ['result' => $result])], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        exit;
    }

    if ($action === 'join') {
        if (!isset($payload['name']) || !is_string($payload['name'])) domino_http_error(422, 'Digite seu nome com texto.');
        $name = domino_name($payload['name']);
        if ($name === '') domino_http_error(422, 'Digite um nome com pelo menos um caractere.');
        if (!$playerId) {
            session_regenerate_id(true);
            $playerId = bin2hex(random_bytes(16));
            $_SESSION['domino_player_id'] = $playerId;
        }
        $player = $database->transaction(fn(array &$state): array => LobbyService::register($state, $playerId, $name));
        echo json_encode(['ok' => true, 'player' => $player], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        exit;
    }
    if (!$playerId) domino_http_error(401, 'Informe seu nome para entrar.');

    $result = $database->transaction(function (array &$state) use ($action, $payload, $playerId): array {
        if (!isset($state['players'][$playerId])) throw new DomainException('Sessão não encontrada. Entre novamente com seu nome.');
        switch ($action) {
            case 'share_replay':
                $id = $payload['roomId'] ?? '';
                $roundNumber = domino_integer($payload['round'] ?? 0);
                if (!is_string($id) || $roundNumber < 1) throw new DomainException('Rodada inv?lida.');
                $history = $state['match_history'][$id] ?? null;
                if (!$history) foreach ($state['results'] as $item) if (($item['id'] ?? '') === $id) { $history = ['id' => $id, 'players' => $item['replayPlayers'] ?? [], 'rounds' => $item['replayRounds'] ?? []]; break; }
                if (!$history) throw new DomainException('Hist?rico da partida n?o encontrado.');
                $history = domino_replay_roster($history, $state['results']);
                $selectedRound = null;
                foreach ($history['rounds'] as $item) if ((int)($item['number'] ?? 0) === $roundNumber) { $selectedRound = $item; break; }
                if (!$selectedRound) throw new DomainException('Rodada n?o encontrada.');
                $token = bin2hex(random_bytes(24));
                $state['shared_replays'][$token] = ['round' => $roundNumber, 'replay' => ['id' => $id, 'players' => $history['players'], 'rounds' => [$selectedRound]]];
                return ['token' => $token, 'round' => $roundNumber];
            case 'replay':
                $id = $payload['roomId'] ?? '';
                if (!is_string($id)) throw new DomainException('Partida inválida.');
                $history = $state['match_history'][$id] ?? null;
                if (!$history) {
                    foreach ($state['results'] as $item) {
                        if (($item['id'] ?? '') === $id && !empty($item['replayRounds'])) {
                            $history = ['id' => $id, 'players' => $item['replayPlayers'] ?? [], 'rounds' => $item['replayRounds']];
                            break;
                        }
                    }
                }
                if (!$history || empty($history['rounds'])) throw new DomainException('Esta partida antiga não possui jogadas gravadas.');
                return $history;
            case 'state':
                return LobbyService::currentState($state, $playerId, max(0, domino_integer($payload['voiceCursor'] ?? 0)));
            case 'open_lobby':
                LobbyService::openLobby($state, $playerId);
                return LobbyService::currentState($state, $playerId);
            case 'home':
                LobbyService::openHome($state, $playerId);
                return LobbyService::currentState($state, $playerId);
            case 'start_solo':
                $room = LobbyService::startSolo($state, $playerId, domino_integer($payload['targetScore'] ?? 6));
                return array_merge($room, ['state' => LobbyService::currentState($state, $playerId)]);
            case 'create_room':
                $room = LobbyService::createPublicRoom($state, $playerId, domino_integer($payload['targetScore'] ?? 6));
                return array_merge($room, ['state' => LobbyService::currentState($state, $playerId)]);
            case 'join_public_room':
                if (!isset($payload['roomId']) || !is_string($payload['roomId'])) throw new DomainException('Escolha uma sala disponível.');
                LobbyService::joinPublicRoom($state, $playerId, $payload['roomId']);
                return LobbyService::currentState($state, $playerId);
            case 'room_team':
                LobbyService::setRoomTeam($state, $playerId, domino_integer($payload['team'] ?? -1), is_string($payload['memberId'] ?? null) ? $payload['memberId'] : '', isset($payload['botIndex']) ? domino_integer($payload['botIndex']) : null);
                return LobbyService::currentState($state, $playerId);
            case 'room_bots':
                LobbyService::setRoomBots($state, $playerId, domino_integer($payload['count'] ?? -1));
                return LobbyService::currentState($state, $playerId);
            case 'join_room':
                if (!isset($payload['roomId']) || !is_string($payload['roomId'])) throw new DomainException('Escolha uma partida aberta.');
                LobbyService::joinOpenRoom($state, $playerId, $payload['roomId']);
                return LobbyService::currentState($state, $playerId);
            case 'invite':
                if (!isset($payload['toId']) || !is_string($payload['toId'])) throw new DomainException('Escolha um jogador para convidar.');
                $invite = LobbyService::invite($state, $playerId, $payload['toId'], domino_integer($payload['targetHumans'] ?? 2), domino_integer($payload['targetScore'] ?? 6));
                return array_merge($invite, ['state' => LobbyService::currentState($state, $playerId)]);
            case 'answer_invite':
                if (!isset($payload['inviteId'], $payload['accept']) || !is_string($payload['inviteId']) || !is_bool($payload['accept'])) throw new DomainException('Resposta de convite inválida.');
                $answer = LobbyService::answerInvite($state, $playerId, $payload['inviteId'], $payload['accept']);
                return array_merge($answer, ['state' => LobbyService::currentState($state, $playerId)]);
            case 'start_room':
                LobbyService::startWaitingRoom($state, $playerId);
                return LobbyService::currentState($state, $playerId);
            case 'play':
                if (!isset($payload['side']) || !is_string($payload['side'])) throw new DomainException('Escolha uma ponta válida da mesa.');
                $side = $payload['side'];
                if (!in_array($side, ['left', 'right'], true)) throw new DomainException('Escolha uma ponta válida da mesa.');
                if (!isset($payload['tileKey']) || !is_string($payload['tileKey']) || !preg_match('/^(?:[0-9]|1[0-2])-(?:[0-9]|1[0-2])$/', $payload['tileKey'])) throw new DomainException('Pedra inválida.');
                LobbyService::play($state, $playerId, $payload['tileKey'], $side);
                return LobbyService::currentState($state, $playerId);
            case 'pass':
                LobbyService::pass($state, $playerId);
                return LobbyService::currentState($state, $playerId);
            case 'leave_room':
                LobbyService::dismissRoom($state, $playerId);
                $state['players'][$playerId]['screen'] = 'home';
                $homeState = LobbyService::currentState($state, $playerId);
                $homeState['screen'] = 'home';
                $homeState['room'] = null;
                return $homeState;
            case 'abandon':
                LobbyService::abandonRoom($state, $playerId);
                return LobbyService::currentState($state, $playerId);
            case 'voice_start':
                LobbyService::startVoiceCall($state, $playerId);
                return LobbyService::currentState($state, $playerId);
            case 'voice_join':
                LobbyService::joinVoiceCall($state, $playerId);
                return LobbyService::currentState($state, $playerId);
            case 'voice_leave':
                LobbyService::leaveVoiceCall($state, $playerId);
                return LobbyService::currentState($state, $playerId);
            case 'voice_signal':
                if (!is_string($payload['toId'] ?? null) || !is_string($payload['signalType'] ?? null)
                    || !is_array($payload['signal'] ?? null) || !is_string($payload['callId'] ?? null)
                    || !is_string($payload['fromConnection'] ?? null) || !is_string($payload['toConnection'] ?? null)) {
                    throw new DomainException('Sinal de chamada inválido.');
                }
                LobbyService::sendVoiceSignal($state, $playerId, $payload['toId'], $payload['signalType'], $payload['signal'],
                    $payload['callId'], $payload['fromConnection'], $payload['toConnection']);
                return [];
            default:
                throw new DomainException('Ação não encontrada.');
        }
    });
    echo json_encode(['ok' => true, 'state' => $result], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
} catch (DomainException $error) {
    domino_http_error(400, $error->getMessage());
} catch (Throwable $error) {
    error_log('[domino] ' . $error->getMessage());
    domino_http_error(500, 'Ocorreu um erro ao processar a partida. Tente novamente.');
}
