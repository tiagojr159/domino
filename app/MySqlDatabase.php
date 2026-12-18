<?php
declare(strict_types=1);

/** MySQL-backed persistence adapter for the state-array services. */
final class MySqlDatabase
{
    private PDO $pdo;
    private const COLLECTIONS = ['players', 'invites', 'rooms', 'results', 'ranking'];

    public function __construct(string $host, string $port, string $database, string $username, string $password, string $charset = 'utf8mb4')
    {
        $dsn = sprintf('mysql:host=%s;port=%s;dbname=%s;charset=%s', $host, $port, $database, $charset);
        $this->pdo = new PDO($dsn, $username, $password, [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false,
        ]);
        $this->ensureSchema();
    }

    public function read(callable $callback)
    {
        $this->pdo->beginTransaction();
        try {
            $value = $callback($this->load());
            $this->pdo->commit();
            return $value;
        } catch (Throwable $error) {
            if ($this->pdo->inTransaction()) $this->pdo->rollBack();
            throw $error;
        }
    }

    public function transaction(callable $callback)
    {
        $locked = (int)$this->pdo->query("SELECT GET_LOCK('domino_state_transaction', 15)")->fetchColumn() === 1;
        if (!$locked) throw new RuntimeException('NÃ£o foi possÃ­vel bloquear os dados do jogo.');
        try {
            $this->pdo->beginTransaction();
            $state = $this->load();
            $result = $callback($state);
            $this->save($state);
            $this->pdo->commit();
            return $result;
        } catch (Throwable $error) {
            if ($this->pdo->inTransaction()) $this->pdo->rollBack();
            throw $error;
        } finally {
            $this->pdo->query("SELECT RELEASE_LOCK('domino_state_transaction')");
        }
    }

    /** Import a complete state array from the former JSON store. */
    public function importState(array $state): void
    {
        $this->transaction(static function (array &$current) use ($state): void {
            $current = array_replace(array_fill_keys(self::COLLECTIONS, []), $state);
        });
    }

    private function ensureSchema(): void
    {
        $schema = [
            'players' => 'id VARCHAR(128) NOT NULL PRIMARY KEY',
            'invites' => 'id VARCHAR(128) NOT NULL PRIMARY KEY',
            'rooms' => 'id VARCHAR(128) NOT NULL PRIMARY KEY',
            'results' => 'id VARCHAR(128) NOT NULL PRIMARY KEY',
            'ranking' => 'id VARCHAR(128) NOT NULL PRIMARY KEY',
        ];
        foreach ($schema as $table => $key) {
            $this->pdo->exec("CREATE TABLE IF NOT EXISTS domino_{$table} ({$key}, payload JSON NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
        }
        $this->pdo->exec("CREATE TABLE IF NOT EXISTS domino_shared_replays (token CHAR(48) NOT NULL PRIMARY KEY, payload JSON NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
        $this->pdo->exec("CREATE TABLE IF NOT EXISTS domino_match_history (id VARCHAR(128) NOT NULL PRIMARY KEY, payload JSON NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
        $this->pdo->exec("CREATE TABLE IF NOT EXISTS domino_metadata (name VARCHAR(64) NOT NULL PRIMARY KEY, value VARCHAR(255) NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
        $this->pdo->exec("INSERT IGNORE INTO domino_metadata (name, value) VALUES ('schema_version', '1')");
    }

    private function load(): array
    {
        $state = [];
        foreach (self::COLLECTIONS as $collection) {
            $state[$collection] = [];
            $statement = $this->pdo->query("SELECT id, payload FROM domino_{$collection}");
            foreach ($statement as $row) {
                $payload = json_decode($row['payload'], true, 512, JSON_THROW_ON_ERROR);
                if ($collection === 'ranking') $state[$collection][] = $payload;
                else $state[$collection][$row['id']] = $payload;
            }
        }
        $state['match_history'] = [];
        $state['shared_replays'] = [];
        foreach ($this->pdo->query('SELECT id, payload FROM domino_match_history') as $row) {
            $state['match_history'][$row['id']] = json_decode($row['payload'], true, 512, JSON_THROW_ON_ERROR);
        }
        foreach ($this->pdo->query('SELECT token, payload FROM domino_shared_replays') as $row) {
            $state['shared_replays'][$row['token']] = json_decode($row['payload'], true, 512, JSON_THROW_ON_ERROR);
        }
        return $state;
    }

    private function save(array $state): void
    {
        $shared = $this->pdo->prepare('INSERT INTO domino_shared_replays (token, payload) VALUES (:token, :payload) ON DUPLICATE KEY UPDATE payload = VALUES(payload)');
        foreach (($state['shared_replays'] ?? []) as $token => $payload) $shared->execute([':token' => $token, ':payload' => json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR)]);
        $history = $this->pdo->prepare('INSERT INTO domino_match_history (id, payload) VALUES (:id, :payload) ON DUPLICATE KEY UPDATE payload = VALUES(payload)');
        foreach (($state['rooms'] ?? []) as $room) {
            if (empty($room['round']) || empty($room['players'])) continue;
            $rounds = $room['replayRounds'] ?? [];
            $rounds[$room['round']['number']] = ['number' => $room['round']['number'], 'events' => $room['round']['events'] ?? []];
            ksort($rounds);
            $record = ['id' => $room['id'], 'players' => $room['players'], 'rounds' => array_values($rounds)];
            $history->execute([':id' => $room['id'], ':payload' => json_encode($record, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR)]);
        }
        foreach (self::COLLECTIONS as $collection) {
            $this->pdo->exec("DELETE FROM domino_{$collection}");
            $statement = $this->pdo->prepare("INSERT INTO domino_{$collection} (id, payload) VALUES (:id, :payload)");
            foreach (($state[$collection] ?? []) as $key => $payload) {
                $id = $collection === 'ranking' ? (string)($payload['id'] ?? $key) : (string)$key;
                if ($id === '') $id = hash('sha256', (string)$key . json_encode($payload));
                $encoded = json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
                $statement->execute([':id' => $id, ':payload' => $encoded]);
            }
        }
    }
}
