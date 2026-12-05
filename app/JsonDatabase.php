<?php
declare(strict_types=1);

final class JsonDatabase
{
    private string $directory;
    private string $lockPath;
    private const FILES = ['players', 'invites', 'rooms', 'results', 'ranking'];

    public function __construct(string $directory)
    {
        $this->directory = $directory;
        $this->lockPath = $directory . DIRECTORY_SEPARATOR . '.lock';
        if (!is_dir($directory) && !mkdir($directory, 0750, true) && !is_dir($directory)) {
            throw new RuntimeException('Não foi possível preparar o armazenamento do jogo.');
        }
        $lock = $this->lock(LOCK_EX);
        try {
            foreach (self::FILES as $file) {
                $path = $directory . DIRECTORY_SEPARATOR . $file . '.json';
                if (!is_file($path)) $this->writeFile($path, []);
            }
        } finally {
            flock($lock, LOCK_UN);
            fclose($lock);
        }
    }

    public function read(callable $callback)
    {
        $lock = $this->lock(LOCK_SH);
        try {
            return $callback($this->load());
        } finally {
            flock($lock, LOCK_UN);
            fclose($lock);
        }
    }

    public function transaction(callable $callback)
    {
        $lock = $this->lock(LOCK_EX);
        try {
            $state = $this->load();
            $result = $callback($state);
            foreach (self::FILES as $file) {
                $this->writeFile($this->directory . DIRECTORY_SEPARATOR . $file . '.json', $state[$file]);
            }
            return $result;
        } finally {
            flock($lock, LOCK_UN);
            fclose($lock);
        }
    }

    private function lock(int $mode)
    {
        $handle = fopen($this->lockPath, 'c');
        if (!$handle) {
            throw new RuntimeException('Não foi possível bloquear o armazenamento.');
        }
        if (!flock($handle, $mode)) {
            fclose($handle);
            throw new RuntimeException('Não foi possível bloquear o armazenamento.');
        }
        @chmod($this->lockPath, 0600);
        return $handle;
    }

    private function load(): array
    {
        $state = [];
        foreach (self::FILES as $file) {
            $raw = @file_get_contents($this->directory . DIRECTORY_SEPARATOR . $file . '.json');
            $decoded = $raw === false ? null : json_decode($raw, true);
            if (!is_array($decoded)) {
                throw new RuntimeException('Um arquivo de dados JSON está inválido: ' . $file . '.json');
            }
            $state[$file] = $decoded;
        }
        return $state;
    }

    private function writeFile(string $path, array $data): void
    {
        $json = json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT);
        if ($json === false) {
            throw new RuntimeException('Não foi possível codificar os dados do jogo.');
        }
        if (is_file($path) && @file_get_contents($path) === $json) return;
        $temporary = $path . '.' . bin2hex(random_bytes(5)) . '.tmp';
        if (file_put_contents($temporary, $json, LOCK_EX) === false) {
            throw new RuntimeException('Não foi possível salvar os dados do jogo.');
        }
        @chmod($temporary, 0600);
        if (!@rename($temporary, $path)) {
            @unlink($temporary);
            throw new RuntimeException('Não foi possível concluir a gravação dos dados.');
        }
        @chmod($path, 0600);
    }
}
