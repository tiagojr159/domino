(() => {
  'use strict';

  const app = document.getElementById('app');
  const toast = document.getElementById('toast');
  const connection = document.getElementById('connection');
  const soundButton = document.getElementById('sound-toggle');
  let csrf = '';
  let current = null;
  let lastRender = '';
  let lastRenderedScreen = '';
  let selectedTile = null;
  let polling = false;
  let soundOn = true;
  let audioContext = null;
  let toastTimer = null;
  let animatedHandRound = '';
  let animatedBoardRound = '';
  let previousBoardKeys = new Set();
  let boardScrollLeft = 0;
  let boardScrollTop = 0;
  let lastBoardSignature = '';
  let celebratedRoundKey = '';
  let roundShuffleKey = '';
  let roundShuffleStartedAt = 0;
  let scoreSnapshot = {roomId: '', a: null, b: null};

  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
  const initials = (name) => {
    const parts = String(name || '?').trim().split(/\s+/).filter(Boolean);
    return esc((parts[0]?.[0] || '?') + (parts.length > 1 ? parts[parts.length - 1][0] : ''));
  };
  const pipCells = {0: [], 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8]};
  function halfMarkup(value) {
    return `<span class="domino-half" aria-hidden="true">${(pipCells[Number(value)] || []).map(cell => `<i class="pip" data-cell="${cell}"></i>`).join('')}</span>`;
  }
  function tileMarkup(a, b, extra = '') {
    const double = Number(a) === Number(b) ? ' double-domino' : '';
    return `<span class="domino${double} ${extra}">${halfMarkup(a)}${halfMarkup(b)}</span>`;
  }
  function showToast(message, duration = 3100, tone = 'error') {
    toast.textContent = message;
    toast.classList.toggle('toast-success', tone === 'success');
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('show'), duration);
  }
  function setConnection(online) {
    connection.classList.toggle('online', online);
    connection.classList.toggle('offline', !online);
    connection.innerHTML = `<span></span>${online ? 'Conectado' : 'Reconectando'}`;
  }
  async function request(action, payload = null) {
    const options = payload === null
      ? {method: 'GET', cache: 'no-store'}
      : {method: 'POST', cache: 'no-store', headers: {'Content-Type': 'application/json', 'X-CSRF-Token': csrf}, body: JSON.stringify({action, ...payload})};
    const url = payload === null ? `api.php?action=${encodeURIComponent(action)}` : 'api.php';
    const response = await fetch(url, options);
    let data;
    try { data = await response.json(); }
    catch (_) { throw new Error('O servidor respondeu em um formato inesperado.'); }
    if (!response.ok || !data.ok) throw new Error(data.error || 'Não foi possível concluir a ação.');
    setConnection(true);
    return data;
  }
  function extractState(response) {
    if (response?.state?.player) return response.state;
    if (response?.state?.state?.player) return response.state.state;
    return null;
  }
  function saveState(next, force = false) {
    if (!next) return;
    const before = current;
    const wasMyTurn = before?.room?.status === 'playing' && before.room.currentSeat === before.room.mySeat;
    const isMyTurn = next.room?.status === 'playing' && next.room.currentSeat === next.room.mySeat;
    current = next;
    if (selectedTile && current.room && !current.room.legalOptions?.[selectedTile] && current.room.mySeat === current.room.currentSeat) selectedTile = null;
    if (!wasMyTurn && isMyTurn) playSound('turn');
    if (before?.room?.status !== 'finished' && next.room?.status === 'finished') {
      if (next.room.winnerTeam !== null) {
        const won = next.room.winnerTeam === next.room.mySeat % 2;
        playSound(won ? 'win' : 'lose');
      }
    }
    const room = next.room;
    const roundResult = room?.roundResult;
    if (roundResult && room.status === 'intermission') {
      const key = `${room.id}:${room.roundNumber}`;
      if (key !== roundShuffleKey) {
        roundShuffleKey = key;
        roundShuffleStartedAt = Date.now();
      }
    }
    if (roundResult?.winnerSeat !== null && roundResult?.winnerSeat !== undefined
      && roundResult.winnerTeam === room.mySeat % 2) {
      const roundKey = `${room.id}:${room.roundNumber}:${roundResult.winnerSeat}`;
      if (roundKey !== celebratedRoundKey) {
        celebratedRoundKey = roundKey;
        showToast(roundResult.winnerSeat === room.mySeat ? 'Você ganhou!' : 'Sua dupla ganhou!', 2000, 'success');
      }
    }
    const renderKey = JSON.stringify(next);
    if (force || renderKey !== lastRender) {
      lastRender = renderKey;
      render(next);
    }
  }
  async function sync() {
    if (polling || !csrf || !current?.player || document.visibilityState === 'hidden') return;
    polling = true;
    try {
      const response = await request('state', {});
      saveState(extractState(response));
    } catch (error) {
      setConnection(false);
      if (current && !current.player) showToast(error.message);
    } finally {
      polling = false;
    }
  }
  async function perform(action, payload = {}) {
    try {
      const response = await request(action, payload);
      const next = extractState(response);
      if (next) saveState(next, true);
      if (action === 'play' || action === 'pass') playSound('tile');
      selectedTile = null;
      return response;
    } catch (error) {
      showToast(error.message);
      await sync();
      return null;
    }
  }
  function targetScoreFromForm() {
    return Number(document.querySelector('[data-field="score"]')?.value || 6);
  }
  async function enterMode(mode) {
    const name = document.querySelector('[data-field="name"]')?.value?.trim() || current?.player?.name || '';
    if (!name) {
      showToast('Digite seu nome para entrar.');
      document.querySelector('[data-field="name"]')?.focus();
      return;
    }
    try {
      await request('join', {name});
      if (mode === 'solo') {
        const response = await request('start_solo', {targetScore: targetScoreFromForm()});
        saveState(extractState(response), true);
      } else {
        const response = await request('open_lobby', {});
        saveState(extractState(response), true);
      }
      selectedTile = null;
    } catch (error) {
      showToast(error.message);
      await sync();
    }
  }
  function playSound(kind) {
    if (!soundOn) return;
    try {
      unlockAudio();
      if (!audioContext) return;
      const notes = kind === 'win' ? [523, 659, 784] : kind === 'lose' ? [392, 330, 262] : kind === 'turn' ? [659, 880] : [210, 160];
      notes.forEach((frequency, index) => {
        const oscillator = audioContext.createOscillator();
        const gain = audioContext.createGain();
        oscillator.type = kind === 'tile' ? 'triangle' : 'sine';
        oscillator.frequency.value = frequency;
        const duration = kind === 'tile' ? .075 : kind === 'turn' ? .16 : .22;
        gain.gain.setValueAtTime(kind === 'tile' ? .045 : .07, audioContext.currentTime + index * .12);
        gain.gain.exponentialRampToValueAtTime(.001, audioContext.currentTime + index * .12 + duration);
        oscillator.connect(gain);
        gain.connect(audioContext.destination);
        oscillator.start(audioContext.currentTime + index * .12);
        oscillator.stop(audioContext.currentTime + index * .12 + duration + .01);
      });
    } catch (_) { /* Audio is an optional browser enhancement. */ }
  }
  function unlockAudio() {
    if (!soundOn) return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      audioContext ||= new AudioCtx();
      if (audioContext.state === 'suspended') audioContext.resume()?.catch?.(() => {});
    } catch (_) { /* Audio is an optional browser enhancement. */ }
  }

  function render(next) {
    const previousBoard = app.querySelector('.board-pieces');
    if (previousBoard) {
      boardScrollLeft = previousBoard.scrollLeft;
      boardScrollTop = previousBoard.scrollTop;
    }
    const screenName = next?.player ? (next.screen || 'home') : 'home';
    const entering = screenName !== lastRenderedScreen;
    lastRenderedScreen = screenName;
    app.classList.toggle('screen-enter', entering);
    const focused = app.contains(document.activeElement) ? document.activeElement : null;
    const focusKey = focused?.getAttribute('data-preserve') || null;
    const focusValue = focused?.value;
    const selection = focused && typeof focused.selectionStart === 'number' ? focused.selectionStart : null;
    if (!next?.player) app.innerHTML = renderHome(null);
    else if (next.screen === 'home') app.innerHTML = renderHome(next);
    else if (next.screen === 'lobby') app.innerHTML = renderLobby(next);
    else if (next.screen === 'waiting') app.innerHTML = renderWaiting(next);
    else app.innerHTML = renderGame(next);
    if (focusKey) {
      const replacement = app.querySelector(`[data-preserve="${CSS.escape(focusKey)}"]`);
      if (replacement) {
        if (focusValue !== undefined) replacement.value = focusValue;
        replacement.focus({preventScroll: true});
        if (selection !== null && replacement.setSelectionRange) replacement.setSelectionRange(selection, selection);
      }
    }
    layoutBoard();
  }
  function renderHome(state) {
    const name = state?.player?.name || '';
    const stats = state?.player?.stats || {};
    return `<section class="screen home-layout">
      <div class="home-copy">
        <div class="eyebrow">A mesa está posta</div>
        <h1 class="display-title">Estratégia, parceria<br>e uma boa partida.</h1>
        <p class="subtle">Monte sua dupla, leia as pontas e jogue no seu ritmo. Chame amigos para a mesa ou enfrente três bots com estilos próprios.</p>
        <div class="hero-dominoes" aria-hidden="true">${tileMarkup(6,6)}${tileMarkup(3,5)}${tileMarkup(1,4)}${tileMarkup(0,2)}</div>
        <div class="feature-row"><span class="feature-chip">♧ Duplas frente a frente</span><span class="feature-chip">♧ Partidas com amigos</span><span class="feature-chip">♧ Ranking salvo</span></div>
      </div>
      <section class="panel entry-panel" aria-label="Entrar no jogo">
        <div class="eyebrow">Bem-vindo à mesa</div>
        <h2 class="panel-heading">${name ? `Olá, ${esc(name)}.` : 'Como podemos chamar você?'}</h2>
        <p class="panel-description">${name ? `Seu placar: ${stats.wins || 0} vitórias · ${stats.losses || 0} derrotas · ${stats.matches || 0} partidas · ${stats.points || 0} pontos.` : 'Escolha seu nome e o tipo de partida para começar.'}</p>
        <label class="field-label" for="player-name">Seu nome</label>
        <input id="player-name" class="text-input" data-field="name" data-preserve="name" maxlength="24" autocomplete="nickname" placeholder="Ex.: João" value="${esc(name)}">
        <div class="form-grid">
          <div><label class="field-label" for="target-score">Pontos para vencer</label><select class="select-input" id="target-score" data-field="score" data-preserve="score">${[1,2,3,4,6,8,10,12,15,20,25,30].map(n => `<option value="${n}" ${n === 6 ? 'selected' : ''}>${n} pontos</option>`).join('')}</select><p class="field-help">O padrão da mesa é 6.</p></div>
          <div><label class="field-label" for="game-mode">Sua partida</label><div id="game-mode" class="field-help" style="padding-top:9px">Escolha abaixo.</div></div>
        </div>
        <div class="mode-actions"><button class="button button-primary" data-action="solo">♟ Jogar contra bots</button><button class="button button-secondary" data-action="multiplayer">♧ Chamar amigos</button></div>
      </section>
    </section>`;
  }
  function inviteCard(invite) {
    return `<div class="invite-card"><div class="player-identity"><span class="avatar">${initials(invite.fromName)}</span><div><div class="player-name">${esc(invite.fromName)}</div><div class="player-meta">Convite para ${invite.targetHumans} jogadores</div></div></div><div class="invite-actions"><button class="button button-primary button-small" data-action="answer" data-id="${esc(invite.id)}" data-accept="1">Aceitar</button><button class="button button-secondary button-small" data-action="answer" data-id="${esc(invite.id)}" data-accept="0">Recusar</button></div></div>`;
  }
  function renderLobby(state) {
    const incoming = state.incomingInvites || [];
    const available = state.availablePlayers || [];
    const openRooms = state.openRooms || [];
    const outgoing = state.outgoingInvites || [];
    const target = Number(document.querySelector('[data-preserve="humans"]')?.value || 2);
    const score = Number(document.querySelector('[data-preserve="lobby-score"]')?.value || 6);
    return `<section class="screen">
      <div class="screen-heading"><div><div class="eyebrow">Sala de espera</div><h1 class="display-title">Encontre sua próxima dupla.</h1><p class="subtle">Olá, ${esc(state.player.name)}. Convide alguém online; as posições vagas serão ocupadas por bots ao iniciar.</p></div><button class="back-button" data-action="home">← Voltar ao início</button></div>
      ${incoming.length ? `<div class="panel side-panel" style="margin-bottom:15px"><div class="section-label">Convites recebidos</div><div class="invite-list">${incoming.map(inviteCard).join('')}</div></div>` : ''}
      <div class="lobby-layout"><section class="panel lobby-main"><div style="display:flex;align-items:center;justify-content:space-between;gap:12px"><div><h2 class="panel-heading">Jogadores disponíveis</h2><p class="panel-description" style="margin-bottom:0">Selecione qualquer pessoa online para enviar um convite.</p></div><div class="online-count">● ${available.length} online</div></div>
        <div class="inline-settings"><div><label class="field-label" for="human-count">Jogadores humanos</label><select class="select-input" id="human-count" data-preserve="humans">${[2,3,4].map(n=>`<option value="${n}" ${n===target?'selected':''}>${n} jogadores</option>`).join('')}</select></div><div><label class="field-label" for="lobby-score">Pontos para vencer</label><select class="select-input" id="lobby-score" data-preserve="lobby-score">${[1,2,3,4,6,8,10,12,15,20,25,30].map(n=>`<option value="${n}" ${n===score?'selected':''}>${n} pontos</option>`).join('')}</select></div></div>
        <div class="player-list">${available.length ? available.map(player => `<div class="player-row"><div class="player-identity"><span class="avatar">${initials(player.name)}</span><div><div class="player-name">${esc(player.name)}</div><div class="player-meta">${player.stats?.wins || 0} vitórias · ${player.stats?.matches || 0} partidas</div></div></div><button class="button button-secondary button-small" data-action="invite" data-id="${esc(player.id)}">Convidar</button></div>`).join('') : `<div class="empty-state">Ninguém disponível por enquanto.<br>Deixe esta tela aberta e convide alguém quando aparecer.</div>`}</div>
        <section class="open-rooms"><div class="open-rooms-heading"><h3>Partidas abertas</h3><span>${openRooms.length} ${openRooms.length===1?'partida':'partidas'}</span></div><div class="open-room-list">${openRooms.length?openRooms.map(room=>`<article class="open-room-card"><div class="open-room-info"><strong>${room.players.map(name=>esc(name)).join(' · ')}</strong><small>Rodada ${room.roundNumber} · ${room.score[0]} × ${room.score[1]} · ${room.openSeats} ${room.openSeats===1?'vaga':'vagas'} de bot</small></div><button class="button button-primary button-small" data-action="join-room" data-id="${esc(room.id)}">Entrar</button></article>`).join(''):'<div class="empty-state">Nenhuma partida com vaga de bot no momento.</div>'}</div></section>
      </section><aside class="lobby-side"><section class="panel side-panel"><div class="section-label">Seu desempenho</div>${renderRanking(state.ranking, state.player.id)}</section><section class="panel side-panel"><div class="section-label">Últimas partidas</div>${renderRecent(state.recentResults)}</section>${outgoing.length ? `<section class="panel side-panel"><div class="section-label">Convites enviados</div>${outgoing.map(item=>`<div class="outgoing-note">Aguardando <strong>${esc(item.toName)}</strong>…</div>`).join('')}</section>` : ''}</aside></div>
    </section>`;
  }
  function renderRanking(ranking, ownId) {
    if (!ranking?.length) return '<div class="empty-state">O ranking aparece depois das primeiras partidas.</div>';
    return `<div class="ranking-list">${ranking.slice(0,8).map((player,index)=>`<div class="rank-row"><span class="rank-position">${String(index+1).padStart(2,'0')}</span><span>${esc(player.name)}${player.id===ownId?' <small>(você)</small>':''}</span><span class="rank-wins">${player.wins}V · ${player.losses}D · ${player.draws}E<br>${player.points} pts</span></div>`).join('')}</div><p class="field-help">V vitórias · D derrotas · E empates. Ordenado por vitórias e pontos.</p>`;
  }
  function renderRecent(results) {
    if (!results?.length) return '<div class="empty-state">Ainda não há resultados registrados.</div>';
    return results.slice(0,5).map(result=>`<div class="recent-row"><strong>${result.winnerTeam===null?'Empate':`Equipe ${result.winnerTeam===0?'A':'B'} venceu`}</strong> · ${result.score?.[0] ?? 0} × ${result.score?.[1] ?? 0}<br>${new Date((result.endedAt||0)*1000).toLocaleDateString('pt-BR')}</div>`).join('');
  }
  function waitingSeatMarkup(seat, room) {
    const isTarget = seat.seat < room.targetHumans;
    const label = seat.type === 'open' ? (isTarget ? 'Aguardando jogador' : 'Bot ao iniciar') : seat.name;
    return `<div class="seat-card ${seat.team===0?'team-one':'team-two'}"><span class="seat-icon">${seat.type==='human'?'♟':seat.type==='open'?(isTarget?'…':'✦'):'✦'}</span><div class="seat-detail"><strong>${esc(label)}</strong><small>Assento ${seat.seat+1} · Equipe ${seat.team===0?'A':'B'}${seat.isYou?' · você':''}</small></div><span class="presence-dot ${seat.online?'online':''}"></span></div>`;
  }
  function renderWaiting(state) {
    const room = state.room;
    const available = state.availablePlayers || [];
    return `<section class="screen waiting-layout"><div class="screen-heading"><div><div class="eyebrow">Sala criada</div><h1 class="display-title">A mesa está quase completa.</h1><p class="subtle">${room.humanCount} de ${room.targetHumans} jogadores humanos chegaram. Convide mais pessoas ou comece com bots.</p></div></div>
      <section class="panel waiting-panel"><div style="display:flex;align-items:center;justify-content:space-between;gap:12px"><div><h2 class="panel-heading">Assentos</h2><p class="panel-description" style="margin-bottom:0">Seus parceiros ficam frente a frente na mesa.</p></div><span class="online-count">${room.humanCount}/${room.targetHumans}</span></div><div class="seat-grid">${room.seats.map(seat=>waitingSeatMarkup(seat,room)).join('')}</div>
      <div class="section-label">Convidar para esta sala</div><div class="player-list">${available.length?available.map(player=>`<div class="player-row"><div class="player-identity"><span class="avatar">${initials(player.name)}</span><div><div class="player-name">${esc(player.name)}</div><div class="player-meta">${player.stats?.wins||0} vitórias</div></div></div><button class="button button-secondary button-small" data-action="invite" data-id="${esc(player.id)}">Convidar</button></div>`).join(''):'<div class="empty-state">Nenhum outro jogador online agora.</div>'}</div>
      ${state.incomingInvites?.length?`<div class="section-label" style="margin-top:18px">Convites recebidos</div><div class="invite-list">${state.incomingInvites.map(inviteCard).join('')}</div>`:''}
      <div class="waiting-actions"><span class="waiting-note">A sala vence com ${room.targetScore} pontos. ${room.openSeats} vaga(s) humana(s) ainda disponível(is).</span><div class="waiting-action-buttons"><button class="button button-secondary" data-action="leave-room">Sair da sala</button><button class="button button-primary" data-action="start-room" ${room.canStartWithBots?'':'disabled'}>Iniciar agora com bots</button></div></div></section>
    </section>`;
  }
  function seatMarkup(seat, room) {
    const relative = (seat.seat - room.mySeat + 4) % 4;
    const position = ['bottom','right','top','left'][relative];
    const currentTurn = room.status === 'playing' && seat.isTurn;
    const teamLabel = seat.seat % 2 === room.mySeat % 2 ? 'Sua equipe' : 'Adversários';
    const remaining = Math.max(0, Number(seat.handCount) || 0);
    const backs = remaining ? `<div class="mini-backs" role="img" aria-label="${remaining} pedras restantes">${Array.from({length:remaining},()=>'<i class="mini-back" aria-hidden="true"></i>').join('')}</div>` : '';
    const turnDetail = currentTurn && seat.turnDeadline
      ? `<small class="bot-thinking">${seat.type === 'bot' ? 'Pensando para jogar' : (seat.isYou ? 'Sua vez · ' : 'Tempo para jogar · ')}<span class="bot-countdown" data-deadline="${Number(seat.turnDeadline)}">${seat.type === 'bot' ? 5 : 30}</span>s</small>`
      : currentTurn
        ? `<small class="bot-thinking">Sua vez de jogar</small>`
        : `<small>${teamLabel}${seat.online?'':' · reconectando'}</small>`;
    return `<div class="table-seat ${position} ${seat.isYou ? 'you-seat' : ''} ${seat.type === 'bot' && !seat.isYou ? 'bot-seat' : ''} ${seat.isThinking ? 'thinking' : ''}"><div class="seat-badge ${currentTurn?'current':''}"><span class="avatar">${initials(seat.name)}</span><span class="seat-label"><strong>${esc(seat.name)}${seat.isYou?' (você)':''}</strong>${turnDetail}</span>${backs}</div></div>`;
  }
  function updateBotCountdowns() {
    const now = Date.now();
    app.querySelectorAll('.bot-countdown[data-deadline]').forEach(node => {
      const seconds = Math.max(0, Math.ceil((Number(node.dataset.deadline) - now) / 1000));
      if (node.textContent !== String(seconds)) node.textContent = String(seconds);
    });
  }
  function handCountMarkerMarkup(seat, room) {
    const relative = (seat.seat - room.mySeat + 4) % 4;
    const position = ['bottom','right','top','left'][relative];
    const count = Math.max(0, Number(seat.handCount) || 0);
    if (!count) return '';
    const label = `${seat.name}: ${count} ${count === 1 ? 'pedra restante' : 'pedras restantes'}`;
    return `<div class="table-count-marker ${position}${seat.isTurn || seat.isThinking ? ' active' : ''}" role="img" aria-label="${esc(label)}">${Array.from({length:count},()=>'<i class="count-rect" aria-hidden="true"></i>').join('')}</div>`;
  }
  function boardTile(entry,index,arriving,shuffleElapsed=0,tileCount=1) {
    const [a,b] = entry.oriented || [entry.tile.a,entry.tile.b];
    const stagger = tileCount > 1 ? Math.round(index * 1400 / (tileCount - 1)) : 0;
    const shuffleOffset = index * 47 % 13;
    return `<div class="board-domino ${arriving?'arriving':''}" data-key="${esc(entry.tile.key)}" style="--delay:${Math.min(index,12)*.018}s;--shuffle-delay:calc(-${shuffleElapsed}ms + ${stagger}ms);--shuffle-duration:${5000-stagger}ms;--shuffle-x:${(shuffleOffset-6)*7}px;--shuffle-y:${((index*31)%9-4)*6}px;--shuffle-rotate:${(index*19)%71-35}deg" title="${esc(entry.name)} jogou ${entry.tile.a}|${entry.tile.b}" aria-label="Pedra ${entry.tile.a} e ${entry.tile.b}, jogada por ${esc(entry.name)}">${tileMarkup(a,b)}</div>`;
  }
  function layoutBoard() {
    const pieces = app.querySelector('.board-pieces');
    if (!pieces) return;
    const tiles = [...pieces.querySelectorAll('.board-domino')];
    if (!tiles.length) return;
    const signature = tiles.map(tile => tile.dataset.key || '').join('|');
    const boardChanged = signature !== lastBoardSignature;
    const oldFirstKey = lastBoardSignature.split('|')[0];
    const newFirstKey = tiles[0].dataset.key || '';
    lastBoardSignature = signature;
    tiles.forEach(tile => {
      tile.style.left = '';
      tile.style.top = '';
      tile.classList.remove('vertical', 'reverse');
    });
    const cell = window.matchMedia('(max-width: 560px)').matches ? 34 : 32;
    const columns = Math.max(8, Math.floor(pieces.clientWidth / cell));
    const runLength = Math.max(2, Math.floor((columns - 1) / 2));
    const canvas = document.createElement('div');
    canvas.className = 'board-canvas';
    pieces.replaceChildren();
    pieces.appendChild(canvas);
    let index = 0;
    let direction = 1;
    let firstCellX = 1;
    let rowY = 0;
    let maxCellX = 1;
    let maxCellY = 1;

    while (index < tiles.length) {
      const count = Math.min(runLength, tiles.length - index);
      for (let offset = 0; offset < count; offset++) {
        const tile = tiles[index++];
        const tileLeftCell = direction > 0 ? firstCellX : firstCellX - 1;
        tile.classList.toggle('reverse', direction < 0);
        tile.style.left = `${tileLeftCell * cell}px`;
        tile.style.top = `${rowY * cell}px`;
        canvas.appendChild(tile);
        maxCellX = Math.max(maxCellX, tileLeftCell + 2);
        maxCellY = Math.max(maxCellY, rowY + 1);
        firstCellX += direction * 2;
      }
      if (index < tiles.length) {
        const endCellX = firstCellX - direction;
        const turn = tiles[index++];
        turn.classList.add('vertical');
        turn.style.left = `${endCellX * cell}px`;
        turn.style.top = `${(rowY + 1) * cell}px`;
        canvas.appendChild(turn);
        maxCellX = Math.max(maxCellX, endCellX + 1);
        maxCellY = Math.max(maxCellY, rowY + 3);
        rowY += 2;
        direction *= -1;
        firstCellX = endCellX + direction;
      }
    }
    canvas.style.width = `${Math.max(pieces.clientWidth, maxCellX * cell)}px`;
    const canvasHeight = maxCellY * cell;
    canvas.style.height = `${canvasHeight}px`;
    canvas.style.marginTop = `${Math.max(0, Math.floor((pieces.clientHeight - canvasHeight) / 2))}px`;
    pieces.classList.add('chain-layout');
    pieces.classList.remove('mobile-chain');
    pieces.addEventListener('scroll', () => {
      boardScrollLeft = pieces.scrollLeft;
      boardScrollTop = pieces.scrollTop;
    }, {passive: true});
    if (boardChanged) {
      pieces.scrollLeft = newFirstKey !== oldFirstKey && oldFirstKey ? 0 : pieces.scrollWidth;
      pieces.scrollTop = newFirstKey !== oldFirstKey && oldFirstKey ? 0 : pieces.scrollHeight;
    } else {
      pieces.scrollLeft = boardScrollLeft;
      pieces.scrollTop = boardScrollTop;
    }
  }
  function getEndAction(side, room) {
    if (!selectedTile || !room.legalOptions?.[selectedTile]?.includes(side)) return '';
    const label = side === 'left' ? '← Jogar à esquerda' : 'Jogar à direita →';
    return `<button class="button button-warm end-drop" data-action="play-side" data-side="${side}">${label}</button>`;
  }
  function roundMessage(room) {
    const result = room.roundResult;
    if (!result) return '';
    let detail = result.winnerTeam === null ? 'Fechamento empatado. Nova distribuição em instantes.' : `Equipe ${result.winnerTeam===0?'A':'B'} marcou ${result.points} ${result.points===1?'ponto':'pontos'} na ${esc(result.kind)}.`;
    if (result.pipTotals) detail += ` Pedras restantes: ${result.pipTotals[0]} × ${result.pipTotals[1]} pontos.`;
    return `<div class="round-banner ${room.status==='intermission'?'intermission':''}">${detail}${room.status==='intermission'?`<br><small>Próxima rodada em ${room.nextRoundIn||0}s · placar ${room.score[0]} × ${room.score[1]}</small>`:''}</div>`;
  }
  function eventSummary(room) {
    const event = [...(room.events||[])].reverse().find(item=>item.type==='play'||item.type==='pass');
    if (!event) return 'A primeira pedra define a rodada.';
    if (event.type==='pass') return `<strong>${esc(event.name)}</strong> passou a vez.`;
    return `<strong>${esc(event.name)}</strong> jogou ${event.tile.a}|${event.tile.b} à ${event.side==='left'?'esquerda':'direita'}.`;
  }
  function renderGame(state) {
    const room = state.room;
    const mySeat = room.mySeat;
    const myTeam = mySeat % 2;
    const sameScoreRoom = scoreSnapshot.roomId === room.id;
    const scoreAChanged = sameScoreRoom && scoreSnapshot.a !== room.score[0];
    const scoreBChanged = sameScoreRoom && scoreSnapshot.b !== room.score[1];
    scoreSnapshot = {roomId: room.id, a: room.score[0], b: room.score[1]};
    const roundKey = `${room.id}:${room.roundNumber||1}`;
    const dealing = animatedHandRound !== roundKey;
    const oldBoard = animatedBoardRound === roundKey ? previousBoardKeys : new Set();
    const arrivingKeys = new Set((room.board||[]).filter(entry=>!oldBoard.has(entry.tile.key)).map(entry=>entry.tile.key));
    animatedHandRound = roundKey;
    animatedBoardRound = roundKey;
    previousBoardKeys = new Set((room.board||[]).map(entry=>entry.tile.key));
    const roundShuffleActive = room.status === 'intermission' && !!room.roundResult
      && roundShuffleKey === roundKey && Date.now() - roundShuffleStartedAt < 5000;
    const shuffleElapsed = roundShuffleActive ? Date.now() - roundShuffleStartedAt : 0;
    const isTurn = room.status==='playing' && room.currentSeat===mySeat;
    const legal = room.legalOptions || {};
    const hand = room.ownHand || [];
    if (selectedTile && !legal[selectedTile]) selectedTile = null;
    const otherSeats = room.seats.map(seat=>seatMarkup(seat,room)).join('');
    const countMarkers = room.seats.map(seat=>handCountMarkerMarkup(seat,room)).join('');
    const board = room.board?.length ? room.board.map((entry,index)=>boardTile(entry,index,arrivingKeys.has(entry.tile.key),shuffleElapsed,room.board.length)).join('') : `<div class="board-empty">A mesa espera a primeira pedra.<small>O maior carroção da rodada abre o jogo.</small></div>`;
    const handTiles = hand.map((tile,index)=>{
      const sides = legal[tile.key] || [];
      const legalClass = sides.length?'legal':'not-legal';
      const selectedClass = selectedTile===tile.key?'selected':'';
      return `<button type="button" class="domino tile-hand ${dealing?'dealing':''} ${legalClass} ${selectedClass}" style="--index:${index}" draggable="${sides.length?'true':'false'}" data-key="${esc(tile.key)}" data-sides="${esc(sides.join(','))}" aria-label="Pedra ${tile.a} e ${tile.b}${sides.length?', disponível para jogar':', indisponível'}" title="${tile.a}|${tile.b}">${halfMarkup(tile.a)}${halfMarkup(tile.b)}</button>`;
    }).join('');
    const turnText = room.status==='intermission'?'Preparando a próxima rodada…':room.status==='playing'?(isTurn?'Sua vez de jogar':`Vez de ${esc(room.seats[room.currentSeat]?.name||'jogador')}`):'Partida encerrada';
    const turnSeat = room.seats[room.currentSeat];
    const sides = selectedTile ? legal[selectedTile] || [] : [];
    const possibleSides = [...new Set(Object.values(legal).flat())];
    const dropActions = isTurn ? (sides.length>1 ? sides : possibleSides).map(side => {
      const label = selectedTile ? (side==='left'?'← Jogar à esquerda':'Jogar à direita →') : (side==='left'?'← Soltar na ponta esquerda':'Soltar na ponta direita →');
      return `<button class="button ${selectedTile?'button-warm':'button-secondary'} end-drop" data-action="play-side" data-side="${side}">${label}</button>`;
    }).join('') : '';
    const helper = room.status==='intermission'?`Rodada ${room.roundNumber} encerrada. O placar continua valendo para a partida.`:!isTurn?'Aguarde sua vez. Suas pedras ficam visíveis apenas para você.':!Object.keys(legal).length?'Você não tem pedra compatível. Passe a vez.':sides.length>1?'Escolha uma ponta ou arraste a pedra até ela.':'Clique numa pedra destacada ou arraste-a até uma ponta.';
    const resultPanel = room.status==='finished' ? `<div class="finish-panel"><div class="eyebrow">Partida concluída · ${room.score[0]} × ${room.score[1]}</div><h2>${room.winnerTeam===myTeam?'Boa partida — sua equipe venceu!':room.winnerTeam===null?'A partida terminou empatada.':'Fim de jogo. Vamos para a próxima?'}</h2><p>${room.winnerTeam===myTeam?'Seus pontos foram registrados no ranking.':'A pontuação da partida foi salva no histórico.'}</p><div class="finish-actions"><button class="button button-primary" data-action="leave-room">Voltar ao lobby</button><button class="button button-secondary" data-action="new-solo">Nova partida com bots</button></div></div>`:'';
    return `<section class="screen game-screen">
        ${resultPanel}
      <div class="game-topline"><div class="game-title-wrap"><h2 class="display-title">Placar da partida</h2><span class="round-label">Rodada ${room.roundNumber||1}</span></div><div class="scoreboard" aria-label="Placar: Equipe A ${room.score[0]}, Equipe B ${room.score[1]}"><div class="score-team team-a"><span>Equipe A</span><strong>${room.score[0]}</strong></div><span class="score-separator">×</span><div class="score-team team-b"><span>Equipe B</span><strong>${room.score[1]}</strong></div></div></div>
      <div class="game-table" aria-label="Mesa de dominó">${otherSeats}<div class="table-hand-counts" aria-label="Pedras restantes por jogador">${countMarkers}</div><div class="table-seat center"><div class="board-zone"><div class="board-pieces ${roundShuffleActive?'round-shuffling':''}">${board}</div><div class="board-values"><span>← ${room.leftEnd===null?'—':room.leftEnd}</span><span>${room.rightEnd===null?'—':room.rightEnd} →</span></div></div>${dropActions?`<div class="side-actions">${dropActions}</div>`:''}</div></div>
      ${room.status!=='finished'&&room.roundResult?roundMessage(room):''}
      <section class="hand-area"><div class="hand-heading"><strong>Sua mão</strong><span>${hand.length} ${hand.length===1?'pedra':'pedras'}</span></div><div class="hand">${handTiles||'<span class="subtle">Você bateu nesta rodada.</span>'}</div><div class="hand-help">${esc(helper)}</div>
        ${isTurn&&room.canPass?'<div class="game-actions"><button class="button button-secondary pass-button" data-action="pass">Passar a vez</button></div>':''}
      </section>
      <div class="game-bottom"><div class="event-strip">${eventSummary(room)}</div>${room.status==='finished'?'<div class="sound-hint">Resultado salvo no ranking.</div>':'<button class="button button-danger button-small" data-action="abandon">Abandonar partida</button>'}</div>
    </section>`;
  }

  app.addEventListener('click', async (event) => {
    unlockAudio();
    const tileButton = event.target.closest('.tile-hand');
    if (tileButton) {
      const key = tileButton.dataset.key;
      const sides = (tileButton.dataset.sides || '').split(',').filter(Boolean);
      if (!current?.room || !sides.length || current.room.status !== 'playing' || current.room.currentSeat !== current.room.mySeat) return;
      if (sides.length === 1) await perform('play', {tileKey: key, side: sides[0]});
      else { selectedTile = key; lastRender = ''; render(current); }
      return;
    }
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const action = button.dataset.action;
    if (action === 'solo' || action === 'multiplayer') return enterMode(action === 'solo' ? 'solo' : 'multi');
    if (action === 'home') {
      return perform('home');
    }
    if (action === 'invite') {
      const targetHumans = current?.room?.status === 'waiting' ? current.room.targetHumans : Number(document.querySelector('[data-preserve="humans"]')?.value || 2);
      const targetScore = current?.room?.targetScore || Number(document.querySelector('[data-preserve="lobby-score"]')?.value || 6);
      const response = await perform('invite', {toId: button.dataset.id, targetHumans, targetScore});
      if (response) showToast('Convite enviado.');
      return;
    }
    if (action === 'join-room') {
      await perform('join_room', {roomId: button.dataset.id});
      return;
    }
    if (action === 'answer') return perform('answer_invite', {inviteId: button.dataset.id, accept: button.dataset.accept === '1'});
    if (action === 'start-room') return perform('start_room');
    if (action === 'play-side') {
      const key = selectedTile || (window.draggedDominoKey || null);
      if (key) return perform('play', {tileKey: key, side: button.dataset.side});
      showToast('Selecione uma pedra ou arraste-a até esta ponta.');
      return;
    }
    if (action === 'pass') return perform('pass');
    if (action === 'abandon') return perform('abandon');
    if (action === 'leave-room') return perform('leave_room');
    if (action === 'new-solo') {
      try {
        await request('leave_room', {});
        const response = await request('start_solo', {targetScore: 6});
        saveState(extractState(response), true);
      } catch (error) { showToast(error.message); await sync(); }
    }
  });
  app.addEventListener('dragstart', (event) => {
    const tile = event.target.closest('.tile-hand');
    if (!tile || !tile.dataset.sides) return event.preventDefault();
    window.draggedDominoKey = tile.dataset.key;
    event.dataTransfer?.setData('text/plain', tile.dataset.key);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
  });
  app.addEventListener('dragover', (event) => {
    if (event.target.closest('.end-drop')) event.preventDefault();
  });
  app.addEventListener('drop', async (event) => {
    const target = event.target.closest('.end-drop');
    if (!target) return;
    event.preventDefault();
    const key = event.dataTransfer?.getData('text/plain') || window.draggedDominoKey;
    if (!key) return;
    selectedTile = key;
    await perform('play', {tileKey: key, side: target.dataset.side});
    window.draggedDominoKey = null;
  });
  soundButton.addEventListener('click', () => {
    soundOn = !soundOn;
    soundButton.textContent = soundOn ? '♫' : '♪';
    soundButton.title = soundOn ? 'Som ligado' : 'Som desligado';
    soundButton.setAttribute('aria-label', soundOn ? 'Desativar sons' : 'Ativar sons');
    if (soundOn) playSound('tile');
  });
  window.setInterval(updateBotCountdowns, 250);
  window.addEventListener('resize', layoutBoard, {passive: true});

  async function start() {
    try {
      const response = await request('bootstrap');
      csrf = response.csrf;
      setConnection(true);
      saveState(response.state || {player: null, screen: 'home'}, true);
    } catch (error) {
      setConnection(false);
      showToast(error.message);
      app.innerHTML = renderHome(null);
    }
    window.setInterval(sync, 1300);
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') sync(); });
  start();
})();
