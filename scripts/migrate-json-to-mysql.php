<?php
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

require_once dirname(__DIR__) . '/app/bootstrap.php';

$directory = dirname(__DIR__) . DIRECTORY_SEPARATOR . 'storage';
$collections = ['players', 'invites', 'rooms', 'results', 'ranking'];
$state = [];
foreach ($collections as $collection) {
    $path = $directory . DIRECTORY_SEPARATOR . $collection . '.json';
    if (!is_file($path)) {
        fwrite(STDERR, "Arquivo legado não encontrado: {$path}\n");
        exit(1);
    }
    $decoded = json_decode((string)file_get_contents($path), true);
    if (!is_array($decoded)) {
        fwrite(STDERR, "Arquivo JSON legado inválido: {$path}\n");
        exit(1);
    }
    $state[$collection] = $decoded;
}

$database = domino_database();
$existing = $database->read(static fn(array $current): bool => array_sum(array_map('count', $current)) > 0);
if ($existing && !in_array('--force', $argv, true)) {
    fwrite(STDERR, "O MySQL já contém dados. Faça backup e use --force para substituir os dados atuais.\n");
    exit(1);
}

$database->importState($state);
fwrite(STDOUT, "Migração concluída: " . array_sum(array_map('count', $state)) . " registros importados para MySQL.\n");
fwrite(STDOUT, "Os arquivos JSON antigos foram mantidos como cópia de segurança.\n");
