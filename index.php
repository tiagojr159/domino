<?php
header("Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob: https://sfxmint.com/dl/domino-09.mp3; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'");
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: same-origin');
header('X-Frame-Options: DENY');
header('Permissions-Policy: camera=(), microphone=(self), geolocation=()');
$turnUrl = getenv('DOMINO_TURN_URL');
$turnUser = getenv('DOMINO_TURN_USERNAME');
$turnCredential = getenv('DOMINO_TURN_CREDENTIAL');
?>
<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="theme-color" content="#0b2b25">
  <meta name="description" content="Jogue dominó em duplas, contra bots ou com seus amigos.">
  <title>Dominó da Mesa</title>
  <?php if ($turnUrl && $turnUser && $turnCredential): ?>
  <meta name="domino-voice-relay" content="<?= htmlspecialchars(json_encode([
      'urls' => $turnUrl, 'username' => $turnUser, 'credential' => $turnCredential,
  ]), ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?>">
  <?php endif; ?>
  <link rel="stylesheet" href="assets/style.css?v=80">
  <script src="assets/app.js?v=74" defer></script>
</head>
<body>
  <div class="ambient ambient-one"></div>
  <div class="ambient ambient-two"></div>
  <div class="page-shell">
    <header class="topbar">
      <a class="brand" href="./" aria-label="Dominó da Mesa, início">
        <span class="brand-mark" aria-hidden="true"><i></i><i></i><b></b></span>
        <span><strong>Dominó</strong><small>DA MESA</small></span>
      </a>
      <div class="top-actions">
        <div id="connection" class="connection"><span></span> Conectando</div>
        <button id="settings-toggle" class="icon-button" type="button" aria-label="Abrir configurações" title="Configurações">⚙</button>
        <button id="sound-toggle" class="icon-button" type="button" aria-label="Ativar ou desativar sons" title="Som ligado">♫</button>
      </div>
    </header>
    <main id="app" aria-live="polite">
      <div class="loading-card"><span class="spinner"></span><p>Preparando a mesa...</p></div>
    </main>
    <footer class="site-footer"><span>Dominó da Mesa</span><span>Uma partida boa começa com calma.</span></footer>
  </div>
  <div id="toast" class="toast" role="status" aria-live="assertive"></div>
</body>
</html>














