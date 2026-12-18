<?php
declare(strict_types=1);

require_once __DIR__ . '/MySqlDatabase.php';
require_once __DIR__ . '/DominoRules.php';
require_once __DIR__ . '/ScoringService.php';
require_once __DIR__ . '/DominoGame.php';
require_once __DIR__ . '/BotAI.php';
require_once __DIR__ . '/RankingService.php';
require_once __DIR__ . '/GameService.php';
require_once __DIR__ . '/LobbyService.php';

function domino_database(): MySqlDatabase
{
    static $database = null;
    if (!$database) {
        $host = getenv('DB_HOST') ?: '127.0.0.1';
        $name = getenv('DB_NAME_DOMINO') ?: 'domino';
        $user = getenv('DB_USER') ?: 'root';
        $password = getenv('DB_PASS') ?: '';
        $database = new MySqlDatabase($host, '3306', $name, $user, $password);
    }
    return $database;
}

function domino_player_id(): ?string
{
    return isset($_SESSION['domino_player_id']) && is_string($_SESSION['domino_player_id']) ? $_SESSION['domino_player_id'] : null;
}

function domino_name(string $name): string
{
    $name = trim(strip_tags($name));
    $name = preg_replace('/[\x00-\x1F\x7F]/u', '', $name) ?? '';
    preg_match_all('/./us', $name, $characters);
    return trim(implode('', array_slice($characters[0] ?? [], 0, 24)));
}

function domino_integer($value): int
{
    if (is_int($value)) return $value;
    if (is_string($value) && preg_match('/^-?\d+$/', $value)) return (int)$value;
    throw new DomainException('Valor numérico inválido.');
}

function domino_http_error(int $status, string $message): void
{
    http_response_code($status);
    echo json_encode(['ok' => false, 'error' => $message], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}
