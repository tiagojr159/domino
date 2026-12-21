(() => {
  'use strict';

  const app = document.getElementById('app');
  const toast = document.getElementById('toast');
  const connection = document.getElementById('connection');
  const settingsButton = document.getElementById('settings-toggle');
  const soundButton = document.getElementById('sound-toggle');
  let csrf = '';
  let current = null;
  let replay = null;
  let replayTimer = null;
  let resultImage = null;
  let resultImageRoom = '';
  let resultImageUrl = '';
  let introRoomId = '';
  let introTimer = null;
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
  let lastBoardAnchorKey = '';
  let lastBoardRoundKey = '';
  let lastBoardAnchorLeft = 0;
  let lastBoardAnchorTop = 0;
  let lastBoardLayoutWidth = 0;
  let lastBoardLayoutHeight = 0;
  let lastBoardLayoutCell = 0;
  let celebratedRoundKey = '';
  let roundShuffleKey = '';
  let roundShuffleStartedAt = 0;
  let roundShuffleSoundKey = '';
  let closingRevealTimer = null;
  let closingRevealKey = '';
  let creatorEndTimer = null;
  let creatorEndRoomId = '';
  let roundBatidaKey = '';
  let roundBatidaTileKey = '';
  let roundBatidaStartedAt = 0;
  const batidaAudio = new Audio('https://sfxmint.com/dl/domino-09.mp3');
  batidaAudio.preload = 'none';
  const dominoImpactAudio = new Audio(encodeURI('2 pedras de domino batendo uma na outra.mp3'));
  dominoImpactAudio.preload = 'auto';
  // Domino shuffle by freesound_community, from Pixabay (Pixabay Content License).
  const dominoShuffleAudio = new Audio('assets/domino-shuffle.mp3');
  dominoShuffleAudio.preload = 'auto';
  const roomIntroAudio = new Audio(encodeURI('images/music_for_videos-jazz-logo-164941.mp3'));
  roomIntroAudio.preload = 'auto';
  let scoreSnapshot = { roomId: '', a: null, b: null };
  let voiceCallId = '';
  let voiceConnectionId = '';
  let voiceRequestVersion = 0;
  let voiceCursor = 0;
  let voiceEnabled = false;
  let voiceBusy = false;
  let settingsOpen = false;
  let narrationToken = 0;
  let narrationAudio = null;
  let narrationUrl = '';
  let narrationRequest = null;
  let narrationFinish = null;
  let voiceSettings = loadVoiceSettings();
  let localAudioStream = null;
  let voiceUpdateChain = Promise.resolve();
  const voicePeers = new Map();
  const voiceAudio = new Map();

  function loadVoiceSettings() {
    try {
      const saved = JSON.parse(localStorage.getItem('dominoVoiceSettings') || '{}');
      return { botThought: saved.botThought === true, gameTips: saved.gameTips === true };
    } catch (_) { return { botThought: false, gameTips: false }; }
  }
  function saveVoiceSettings() {
    try { localStorage.setItem('dominoVoiceSettings', JSON.stringify(voiceSettings)); } catch (_) { /* Preferências locais são opcionais. */ }
  }
  function speakNeural(text) {
    if (!text) return;
    const token = ++narrationToken;
    narrationRequest?.abort();
    narrationRequest = new AbortController();
    narrationFinish?.();
    if (narrationAudio) {
      narrationAudio.pause();
      narrationAudio = null;
    }
    if (narrationUrl) URL.revokeObjectURL(narrationUrl);
    narrationUrl = '';
    (async () => {
      const form = new FormData();
      form.append('text', text);
      form.append('voice', 'pt-BR-AntonioNeural');
      const response = await fetch('../news/api/tts/', { method: 'POST', body: form, signal: narrationRequest.signal });
      if (token !== narrationToken) return;
      if (!response.ok) throw new Error('TTS neural indisponível');
      const blob = await response.blob();
      if (!blob.size || token !== narrationToken) return;
      const url = narrationUrl = URL.createObjectURL(blob);
      const audio = narrationAudio = new Audio(url);
      try {
        const ended = new Promise(resolve => {
          narrationFinish = resolve;
          audio.addEventListener('ended', resolve, { once: true });
          audio.addEventListener('error', resolve, { once: true });
        });
        await audio.play();
        await ended;
      }
      catch (_) { /* O navegador pode bloquear áudio automático. */ }
      finally {
        if (narrationFinish) narrationFinish = null;
        if (narrationAudio === audio) narrationAudio = null;
        URL.revokeObjectURL(url);
        if (narrationUrl === url) narrationUrl = '';
      }
    })().catch(() => { });
  }
  function gameTip(room) {
    const options = room.legalOptions || {};
    const hand = room.ownHand || [];
    const candidates = [];
    for (const [key, sides] of Object.entries(options)) {
      const tile = hand.find(item => item.key === key);
      if (!tile) continue;
      for (const side of sides) {
        const newEnd = room.board?.length
          ? (side === 'left' ? (tile.a === room.leftEnd ? tile.b : tile.a) : (tile.a === room.rightEnd ? tile.b : tile.a))
          : tile.b;
        const remaining = hand.filter(item => item.key !== key);
        const support = remaining.filter(item => item.a === newEnd || item.b === newEnd).length;
        candidates.push({
          tile, side, newEnd, support, points: tile.a + tile.b,
          score: (tile.a + tile.b) * .4 + (tile.a === tile.b ? 1 + tile.a * .12 : 0) + support * .65
        });
      }
    }
    candidates.sort((a, b) => b.score - a.score);
    const choice = candidates[0];
    if (!choice) return room.canPass ? 'Dica: passe a vez. Nenhuma pedra da sua mão combina com as pontas atuais.' : '';
    const direction = choice.side === 'left' ? 'à esquerda' : 'à direita';
    const opening = !room.board?.length;
    const reason = opening
      ? `Ela baixa ${choice.points} pontos da sua mão e abre a rodada com ${choice.tile.a} e ${choice.tile.b}.`
      : choice.support
        ? `Ela reduz ${choice.points} pontos da sua mão e mantém o ${choice.newEnd} na ponta, que combina com mais ${choice.support} ${choice.support === 1 ? 'pedra' : 'pedras'} suas.`
        : `Ela reduz ${choice.points} pontos da sua mão sem deixar outra pedra compatível com o ${choice.newEnd}.`;
    return `Dica: jogue ${choice.tile.a} com ${choice.tile.b} ${direction}. ${reason}`;
  }

  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
  const initials = (name) => {
    const parts = String(name || '?').trim().split(/\s+/).filter(Boolean);
    return esc((parts[0]?.[0] || '?') + (parts.length > 1 ? parts[parts.length - 1][0] : ''));
  };
  const pipCells = {
    0: [], 1: [4], 2: [0, 11], 3: [0, 4, 11], 4: [0, 2, 9, 11],
    5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8],
    7: [0, 2, 3, 5, 6, 9, 11], 8: [0, 2, 3, 5, 6, 8, 9, 11],
    9: [0, 2, 3, 4, 5, 6, 8, 9, 11], 10: [0, 2, 3, 4, 5, 6, 8, 9, 10, 11],
    11: [0, 1, 2, 3, 4, 5, 6, 8, 9, 10, 11], 12: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]
  };
  function halfMarkup(value) {
    return `<span class="domino-half${Number(value) > 6 ? ' high-pip' : ''}" aria-hidden="true">${(pipCells[Number(value)] || []).map(cell => `<i class="pip" data-cell="${cell}"></i>`).join('')}</span>`;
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
      ? { method: 'GET', cache: 'no-store' }
      : { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf }, body: JSON.stringify({ action, ...payload }) };
    const url = payload === null ? `api.php?action=${encodeURIComponent(action)}` : action === 'shared_replay' ? `api.php?action=shared_replay&${new URLSearchParams(payload)}` : 'api.php';
    const method = action === 'shared_replay' ? { method: 'GET', cache: 'no-store' } : options;
    const response = await fetch(url, method);
    let data;
    try { data = await response.json(); }
    catch (_) { throw new Error('O servidor respondeu em um formato inesperado.'); }
    if (!response.ok || !data.ok) {
      const error = new Error(data.error || 'N\u00e3o foi poss\u00edvel concluir a a\u00e7\u00e3o.');
      error.status = response.status;
      throw error;
    }
    setConnection(true);
    return data;
  }
  function closeVoicePeer(playerId) {
    const peer = voicePeers.get(playerId);
    if (peer) {
      voicePeers.delete(playerId);
      clearTimeout(peer.voiceConnectTimer);
      peer.close();
    }
    const audio = voiceAudio.get(playerId);
    if (audio) {
      audio.srcObject = null;
      audio.remove();
      voiceAudio.delete(playerId);
    }
  }
  function stopVoiceTransport() {
    for (const playerId of [...voicePeers.keys()]) closeVoicePeer(playerId);
    if (localAudioStream) {
      localAudioStream.getTracks().forEach(track => track.stop());
      localAudioStream = null;
    }
    voiceEnabled = false;
  }
  async function sendVoiceSignal(participant, peer, signalType, signal) {
    if (!voiceEnabled || !voiceCallId || voicePeers.get(participant.id) !== peer) return;
    try {
      await request('voice_signal', {
        toId: participant.id, signalType, signal, callId: voiceCallId,
        fromConnection: voiceConnectionId, toConnection: participant.connectionId,
      });
    } catch (error) {
      if (voiceEnabled && voicePeers.get(participant.id) === peer) showToast(error.message);
    }
  }
  async function createVoicePeer(participant, shouldOffer, callId) {
    if (!voiceEnabled || callId !== voiceCallId || voicePeers.has(participant.id)) return voicePeers.get(participant.id);
    const iceServers = [{ urls: 'stun:stun.l.google.com:19302' }];
    const relay = document.querySelector('meta[name="domino-voice-relay"]')?.content;
    if (relay) iceServers.push(JSON.parse(relay));
    const peer = new RTCPeerConnection({ iceServers });
    peer.pendingVoiceIce = [];
    peer.voiceConnectionId = participant.connectionId;
    voicePeers.set(participant.id, peer);
    peer.voiceConnectTimer = setTimeout(() => {
      if (voicePeers.get(participant.id) !== peer || peer.connectionState === 'connected') return;
      peer.voiceTimedOut = true;
      renderVoiceControl(current?.room);
    }, 20000);
    localAudioStream?.getTracks().forEach(track => peer.addTrack(track, localAudioStream));
    peer.onicecandidate = event => {
      if (event.candidate) sendVoiceSignal(participant, peer, 'candidate', event.candidate.toJSON());
    };
    peer.ontrack = event => {
      if (voicePeers.get(participant.id) !== peer) return;
      let audio = voiceAudio.get(participant.id);
      if (!audio) {
        audio = document.createElement('audio');
        audio.autoplay = true;
        audio.playsInline = true;
        audio.setAttribute('aria-label', 'Áudio de ' + participant.name);
        document.body.appendChild(audio);
        voiceAudio.set(participant.id, audio);
      }
      audio.srcObject = event.streams[0] || new MediaStream([event.track]);
      audio.play().catch(error => {
        if (error.name === 'NotAllowedError') showToast('Toque na tela para ouvir a chamada.', 4000);
      });
    };
    peer.onconnectionstatechange = () => {
      if (peer.connectionState === 'connected') {
        clearTimeout(peer.voiceConnectTimer);
        peer.voiceTimedOut = false;
      }
      if (voicePeers.get(participant.id) === peer) renderVoiceControl(current?.room);
    };
    if (shouldOffer && callId === voiceCallId) {
      const offer = await peer.createOffer();
      await peer.setLocalDescription(offer);
      await sendVoiceSignal(participant, peer, 'offer', peer.localDescription.toJSON());
    }
    return peer;
  }
  async function handleVoiceSignal(signal, call) {
    const participant = (call.participants || []).find(person => person.id === signal.fromId);
    if (!participant || !voiceEnabled) return;
    let peer = voicePeers.get(signal.fromId);
    if (!peer) peer = await createVoicePeer(participant, false, call.id);
    if (!peer) return;
    if (signal.type === 'offer') {
      await peer.setRemoteDescription(signal.data);
      for (const candidate of peer.pendingVoiceIce.splice(0)) await peer.addIceCandidate(candidate);
      const answer = await peer.createAnswer();
      await peer.setLocalDescription(answer);
      await sendVoiceSignal(participant, peer, 'answer', peer.localDescription.toJSON());
    } else if (signal.type === 'answer' && peer.signalingState === 'have-local-offer') {
      await peer.setRemoteDescription(signal.data);
      for (const candidate of peer.pendingVoiceIce.splice(0)) await peer.addIceCandidate(candidate);
    } else if (signal.type === 'candidate') {
      if (peer.remoteDescription) await peer.addIceCandidate(signal.data);
      else peer.pendingVoiceIce.push(signal.data);
    }
  }
  async function handleVoiceState(room) {
    const voice = room?.voice;
    const call = voice?.call;
    const playerId = current?.player?.id;
    const latestCall = current?.room?.voice?.call;
    const connectionId = call?.participants.find(person => person.id === playerId)?.connectionId ?? '';
    const latestConnection = latestCall?.participants.find(person => person.id === playerId)?.connectionId ?? '';
    if (call?.id !== latestCall?.id || connectionId !== latestConnection) return;
    if (!call?.isParticipant || !voiceEnabled) {
      if (voiceEnabled) stopVoiceTransport();
      voiceCallId = '';
      voiceConnectionId = '';
      voiceCursor = 0;
      return;
    }
    if (call.id !== voiceCallId || connectionId !== voiceConnectionId) {
      for (const id of [...voicePeers.keys()]) closeVoicePeer(id);
      voiceCallId = call.id;
      voiceConnectionId = connectionId;
      voiceCursor = 0;
    }
    const participants = call.participants.filter(person => person.id !== playerId);
    const connections = new Map(participants.map(person => [person.id, person.connectionId]));
    for (const [id, peer] of voicePeers) {
      if (connections.get(id) !== peer.voiceConnectionId) closeVoicePeer(id);
    }
    for (const participant of participants) {
      const shouldOffer = String(playerId) < String(participant.id);
      try { await createVoicePeer(participant, shouldOffer, call.id); }
      catch (error) { showToast('Não foi possível conectar o áudio da mesa.'); }
    }
    for (const signal of voice.signals || []) {
      if (signal.seq <= voiceCursor) continue;
      try { await handleVoiceSignal(signal, call); }
      catch (error) { showToast('Falha ao conectar um jogador à chamada.'); }
      voiceCursor = Math.max(voiceCursor, signal.seq);
    }
    if (Number.isInteger(voice.cursor)) voiceCursor = Math.max(voiceCursor, voice.cursor);
  }
  async function toggleVoiceCall(reconnect = false) {
    if (voiceBusy) return;
    const call = current?.room?.voice?.call;
    const roomId = current?.room?.id;
    const alreadyJoined = !!call?.isParticipant && voiceEnabled;
    voiceBusy = true;
    if (current) render(current);
    try {
      if (alreadyJoined && !reconnect) {
        voiceRequestVersion++;
        const response = await request('voice_leave', {});
        voiceRequestVersion++;
        stopVoiceTransport();
        const next = extractState(response);
        if (next) saveState(next, true);
        showToast('Você saiu da chamada.', 2200, 'success');
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection) {
        throw new Error('Este navegador não permite chamadas de áudio nesta página.');
      }
      if (!localAudioStream) {
        localAudioStream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
          video: false
        });
      }
      if (current?.room?.id !== roomId) throw new Error('A mesa mudou. Abra a chamada na mesa atual.');
      const latestCall = current?.room?.voice?.call;
      voiceRequestVersion++;
      const response = await request(latestCall ? 'voice_join' : 'voice_start', {});
      voiceRequestVersion++;
      const next = extractState(response);
      if (!next?.room?.voice?.call?.isParticipant) throw new Error('A chamada já terminou.');
      voiceEnabled = true;
      saveState(next, true);
      showToast(latestCall ? 'Você entrou na chamada da mesa.' : 'Chamada iniciada para todos da mesa.', 2600, 'success');
    } catch (error) {
      stopVoiceTransport();
      showToast(error.message || 'Não foi possível acessar o microfone.');
    } finally {
      voiceBusy = false;
      if (current) render(current);
    }
  }
  function extractState(response) {
    if (response?.state?.player) return response.state;
    if (response?.state?.state?.player) return response.state.state;
    return null;
  }
  function saveState(next, force = false) {
    if (!next) return;
    const before = current;
    const roomJustStarted = next.room?.status === 'playing' && before?.room?.id === next.room.id && before.room.status === 'waiting' && introRoomId !== next.room.id;
    if (roomJustStarted) { introRoomId = next.room.id; introTimer = Date.now() + 2000; if (soundOn) { roomIntroAudio.currentTime = 0; roomIntroAudio.play().catch(() => {}); } }
    const creatorEnded = next.room?.endReason === 'creator_left' && next.room.status === 'finished'
      && before?.room?.id === next.room.id && before.room.status !== 'finished';
    const wasMyTurn = before?.room?.status === 'playing' && before.room.currentSeat === before.room.mySeat;
    const isMyTurn = next.room?.status === 'playing' && next.room.currentSeat === next.room.mySeat;
    current = next;
    if (creatorEnded && creatorEndRoomId !== next.room.id) {
      creatorEndRoomId = next.room.id;
      window.clearTimeout(creatorEndTimer);
      creatorEndTimer = window.setTimeout(async () => {
        if (current?.room?.id !== creatorEndRoomId || current?.room?.endReason !== 'creator_left') return;
        await perform('leave_room');
        if (current?.screen === 'lobby') await perform('home');
        creatorEndRoomId = '';
      }, 5000);
    }
    if (voiceSettings.gameTips && !wasMyTurn && isMyTurn) speakNeural(gameTip(next.room));
    if (selectedTile && current.room && !current.room.legalOptions?.[selectedTile] && current.room.mySeat === current.room.currentSeat) selectedTile = null;
    if (!wasMyTurn && isMyTurn) playSound('turn');
    if (before?.room?.status !== 'finished' && next.room?.status === 'finished') {
      if (next.room.winnerTeam !== null) {
        const won = next.room.winnerTeam === next.room.mySeat % 2;
        playSound(won ? 'win' : 'lose');
        if (soundOn) {
          roomIntroAudio.currentTime = 0;
          roomIntroAudio.play().catch(() => {});
        }
      }
    }
    const room = next.room;
    const previousRoom = before?.room;
    if (room && previousRoom && previousRoom.id === room.id && previousRoom.roundNumber === room.roundNumber) {
      const previousPasses = new Set((previousRoom.events || [])
        .filter(event => event.type === 'pass')
        .map(event => event.id ?? `${event.seat}:${event.at || ''}`));
      const newPass = [...(room.events || [])].reverse().find(event => event.type === 'pass'
        && !previousPasses.has(event.id ?? `${event.seat}:${event.at || ''}`));
      if (newPass && soundOn) {
        dominoImpactAudio.currentTime = 0;
        dominoImpactAudio.play().catch(() => playSound('tile'));
      }
    }
    if (voiceSettings.botThought && previousRoom && room && previousRoom.id === room.id
      && previousRoom.roundNumber === room.roundNumber) {
      const previousEvents = new Set((previousRoom.events || []).map(event => `${event.type}:${event.seat}:${event.tile?.key || ''}:${event.side || ''}`));
      const newBotPlay = (room.events || []).filter(event => event.type === 'play'
        && room.seats?.find(seat => seat.seat === event.seat)?.type === 'bot'
        && event.strategy
        && !previousEvents.has(`${event.type}:${event.seat}:${event.tile?.key || ''}:${event.side || ''}`)).at(-1);
      if (newBotPlay) speakNeural(newBotPlay.strategy);
    }
    const roundResult = room?.roundResult;
    if (roundResult && previousRoom?.id === room.id && (previousRoom.roundNumber !== room.roundNumber || !previousRoom.roundResult)) {
      const winnerTeam = roundResult.winnerTeam;
      const teamNames = [0, 1].map(team => room.seats.filter(seat => seat.team === team).map(seat => seat.name).join(' e '));
      const phrase = winnerTeam === null
        ? `Rodada ${room.roundNumber}: empate no fechamento. Ningu?m marcou pontos.`
        : `Rodada ${room.roundNumber}: equipe ${winnerTeam === 0 ? 'A' : 'B'}, ${teamNames[winnerTeam]}, venceu por ${roundResult.kind || roundResult.reason} e marcou ${roundResult.points} ${roundResult.points === 1 ? 'ponto' : 'pontos'}.`;
      speakNeural(phrase);
    }
    const lastWinnerPlay = [...(room?.events || [])].reverse().find(event =>
      event.type === 'play' && event.seat === roundResult?.winnerSeat);
    const winningTileKey = roundResult?.winningTileKey || lastWinnerPlay?.tile?.key || '';
    const batidaKey = roundResult?.reason === 'batida' && room
      ? room.id + ':' + room.roundNumber + ':' + roundResult.winnerSeat : '';
    if (batidaKey && winningTileKey && batidaKey !== roundBatidaKey) {
      roundBatidaKey = batidaKey;
      roundBatidaTileKey = winningTileKey;
      roundBatidaStartedAt = Date.now();
      if (soundOn && before?.room?.id === room.id && before.room.roundNumber === room.roundNumber) {
        batidaAudio.play().catch(() => { if (soundOn) playSound('tile'); });
        playSound('win');
      }
      const highlightRoomId = room.id;
      const highlightRoundNumber = room.roundNumber;
      window.setTimeout(() => {
        if (current?.room?.id === highlightRoomId && current.room.roundNumber === highlightRoundNumber) {
          render(current);
        }
      }, 10000);
    }
    if (roundResult && room.status === 'intermission') {
      const key = `${room.id}:${room.roundNumber}`;
      if (key !== roundShuffleKey) {
        roundShuffleKey = key;
        roundShuffleStartedAt = Number(room.shuffleAt) > 0
          ? Number(room.shuffleAt) * 1000
          : Date.now() + 10000;
        playShuffleSounds(room, key, roundShuffleStartedAt);
      }
    }
    if (roundResult?.winnerSeat !== null && roundResult?.winnerSeat !== undefined
      && roundResult.winnerTeam === room.mySeat % 2) {
      const roundKey = `${room.id}:${room.roundNumber}:${roundResult.winnerSeat}`;
      if (roundKey !== celebratedRoundKey) {
        celebratedRoundKey = roundKey;
        const celebrationMessage = roundResult.winnerSeat === room.mySeat ? 'Você ganhou!' : 'Sua dupla ganhou!';
        const celebrationDelay = room.status === 'finished' ? -1 : roundResult.reason === 'batida' && roundBatidaKey === roundKey
          ? Math.max(0, 2000 - (Date.now() - roundBatidaStartedAt)) : 0;
        if (celebrationDelay >= 0) window.setTimeout(() => {
          if (current?.room?.id === room.id
            && current.room.roundNumber === room.roundNumber
            && current.room.roundResult?.winnerSeat === roundResult.winnerSeat) {
            showToast(celebrationMessage, 2000, 'success');
          }
        }, celebrationDelay);
      }
    }
    const renderKey = JSON.stringify(next);
    if (force || renderKey !== lastRender) {
      lastRender = renderKey;
      render(next);
    }
    voiceUpdateChain = voiceUpdateChain.then(() => handleVoiceState(next.room)).catch(() => { });
  }
  async function sync() {
    if (polling || !csrf || (document.visibilityState === 'hidden' && !voiceEnabled)) return;
    polling = true;
    const requestVersion = voiceRequestVersion;
    try {
      if (current?.player) {
        const response = await request('state', { voiceCursor });
        if (requestVersion === voiceRequestVersion) saveState(extractState(response));
      } else {
        const response = await request('bootstrap');
        csrf = response.csrf || csrf;
        saveState(response.state || { player: null, screen: 'home' }, false);
      }
    } catch (error) {
      setConnection(false);
    } finally {
      polling = false;
    }
  }
  async function perform(action, payload = {}) {
    try {
      const response = await request(action, payload);
      const next = extractState(response);
      if (next) {
        if (action === 'leave_room') { next.screen = 'home'; next.room = null; }
        saveState(next, true);
      }
      if (action === 'pass') playSound('tile');
      selectedTile = null;
      return response;
    } catch (error) {
      if (error.status === 401) {
        clearInterval(replayTimer);
        replayTimer = null;
        replay = null;
        stopVoiceTransport();
        current = null;
        try {
          const response = await request('bootstrap');
          csrf = response.csrf || csrf;
          saveState(response.state || { player: null, screen: 'home' }, true);
          showToast('Sua sess\u00e3o expirou. Voc\u00ea voltou ao in\u00edcio.');
        } catch (_) {
          setConnection(false);
          showToast(error.message);
        }
        return null;
      }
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
      await request('join', { name });
      if (mode === 'solo') {
        const response = await request('start_solo', { targetScore: targetScoreFromForm() });
        saveState(extractState(response), true);
      } else if (mode === 'create-room') {
        const response = await request('create_room', { targetScore: targetScoreFromForm() });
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
  function playShuffleSounds(room, key, startAt) {
    if (!soundOn || roundShuffleSoundKey === key) return;
    roundShuffleSoundKey = key;
    const delay = startAt - Date.now();
    if (delay < -5000 || delay > 10000) return;
    window.setTimeout(() => {
      if (!soundOn || current?.room?.id !== room.id || current.room.roundNumber !== room.roundNumber
        || current.room.status !== 'intermission') return;
      const audio = dominoShuffleAudio.cloneNode();
      audio.volume = .58;
      const movingMsLeft = Math.max(0, 5000 - (Date.now() - startAt));
      audio.play().then(() => {
        window.setTimeout(() => {
          audio.pause();
          audio.currentTime = 0;
        }, movingMsLeft);
      }).catch(() => playSound('tile'));
    }, Math.max(0, delay));
  }
  function unlockAudio() {
    if (!soundOn) return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      audioContext ||= new AudioCtx();
      if (audioContext.state === 'suspended') audioContext.resume()?.catch?.(() => { });
    } catch (_) { /* Audio is an optional browser enhancement. */ }
  }

  function renderVoiceControl(room) {
    const topLine = app.querySelector('.game-topline');
    const scoreboard = topLine?.querySelector('.scoreboard');
    if (!topLine || !scoreboard || !room || room.status === 'finished') return;
    topLine.querySelector('.voice-control')?.remove();
    const call = room.voice?.call;
    const joined = !!call?.isParticipant && voiceEnabled;
    const incoming = !!call?.incoming;
    const connected = [...voicePeers.values()].filter(peer => peer.connectionState === 'connected').length;
    const failed = joined && [...voicePeers.values()].some(peer => peer.voiceTimedOut || peer.connectionState === 'failed');
    const label = voiceBusy ? 'Conectando' : joined ? 'Sair' : call?.isParticipant ? 'Reconectar' : incoming ? 'Atender' : 'Ligar';
    const title = joined ? 'Sair da chamada da mesa' : call?.isParticipant ? 'Reconectar à chamada da mesa' : incoming ? 'Atender chamada de ' + call.startedByName : 'Ligar para todos da mesa';
    const control = document.createElement('div');
    control.className = 'voice-control';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'voice-call-button' + (joined ? ' voice-joined' : '') + (incoming ? ' voice-incoming' : '');
    button.dataset.action = 'voice-toggle';
    button.setAttribute('aria-label', title);
    button.title = room.humanCount < 2 ? 'A chamada precisa de pelo menos duas pessoas na mesa.' : title;
    button.disabled = room.humanCount < 2 || voiceBusy;
    button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.8 19.8 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.12 4.2 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.12.96.35 1.9.69 2.8a2 2 0 0 1-.45 2.11L8.08 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.9.34 1.84.57 2.8.69A2 2 0 0 1 22 16.92z"/></svg>';
    const buttonText = document.createElement('span');
    buttonText.textContent = label;
    button.append(buttonText);
    control.append(button);
    if (call || room.humanCount < 2) {
      const status = document.createElement('small');
      status.className = 'voice-call-status';
      status.setAttribute('aria-live', 'polite');
      status.textContent = incoming
        ? call.startedByName + ' está chamando'
        : joined ? (failed ? 'Falha no áudio' : call.participantCount === 1 ? 'Aguardando jogadores' : 'Áudio conectado: ' + connected + '/' + (call.participantCount - 1))
          : call ? 'Toque para reconectar'
            : 'Precisa de 2 pessoas';
      control.append(status);
    }
    if (failed) {
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'voice-call-button';
      retry.dataset.action = 'voice-reconnect';
      retry.textContent = 'Reconectar';
      retry.disabled = voiceBusy;
      control.append(retry);
    }
    topLine.insertBefore(control, scoreboard);
  }

  function applyBatidaHighlight(room) {
    const result = room?.roundResult;
    if (result?.reason !== 'batida') return;
    const roundKey = room.id + ':' + room.roundNumber + ':' + result.winnerSeat;
    if (roundBatidaKey !== roundKey || Date.now() - roundBatidaStartedAt >= 10000) return;
    const lastPlay = [...(room.events || [])].reverse().find(event =>
      event.type === 'play' && event.seat === result.winnerSeat);
    const tileKey = result.winningTileKey || lastPlay?.tile?.key || roundBatidaTileKey;
    if (!tileKey) return;
    const tile = [...app.querySelectorAll('.board-domino')].find(piece => piece.dataset.key === tileKey);
    tile?.classList.add('batida-highlight');
  }

  function applyTeamIndicators(room) {
    app.querySelectorAll('.game-table > .table-seat:not(.center)').forEach(seatNode => {
      const seat = Number(seatNode.dataset.seat);
      const relativeSeat = (seat - room.mySeat + 4) % 4;
      const isPartner = relativeSeat === 2;
      const team = Number(seatNode.dataset.team);
      const letter = team === 0 ? 'A' : 'B';
      seatNode.classList.add(team === 0 ? 'team-a-seat' : 'team-b-seat');
      if (isPartner) seatNode.classList.add('partner-seat');
      const label = seatNode.querySelector('.seat-label');
      if (!label || label.querySelector('.seat-team-marker')) return;
      if (seatNode.classList.contains('bot-seat')) return;
      const marker = document.createElement('small');
      marker.className = 'seat-team-marker';
      marker.textContent = 'Equipe ' + letter;
      marker.title = isPartner ? 'Sua dupla, sentada à sua frente' : 'Equipe ' + letter;
      const firstSmall = label.querySelector('small');
      if (firstSmall) label.insertBefore(marker, firstSmall);
      else label.append(marker);
    });
  }

  function render(next) {
    const previousBoard = app.querySelector('.board-pieces');
    if (previousBoard) {
      boardScrollLeft = previousBoard.scrollLeft;
      boardScrollTop = previousBoard.scrollTop;
    }
    const screenName = replay ? 'replay' : settingsOpen ? 'settings' : next?.player ? (next.screen || 'home') : 'home';
    const entering = screenName !== lastRenderedScreen;
    lastRenderedScreen = screenName;
    app.classList.toggle('screen-enter', entering);
    const focused = app.contains(document.activeElement) ? document.activeElement : null;
    const focusKey = focused?.getAttribute('data-preserve') || null;
    const focusValue = focused?.value;
    const selection = focused && typeof focused.selectionStart === 'number' ? focused.selectionStart : null;
    if (replay) app.innerHTML = renderReplay();
    else if (settingsOpen) app.innerHTML = renderSettings();
    else if (!next?.player) app.innerHTML = renderHome(next);
    else if (next.screen === 'home') app.innerHTML = renderHome(next);
    else if (next.screen === 'lobby') app.innerHTML = renderLobby(next);
    else if (next.screen === 'waiting') app.innerHTML = renderWaiting(next);
    else app.innerHTML = renderGame(next);
    const floatingInvite = next?.incomingInvites?.[0];
    if (floatingInvite) app.insertAdjacentHTML('beforeend', `<aside class="floating-invite" role="dialog" aria-live="polite"><span class="eyebrow">Convite para jogar</span><strong>${esc(floatingInvite.fromName)} convidou você</strong><small>Sala para ${floatingInvite.targetHumans} jogadores</small><div class="floating-invite-actions"><button class="button button-primary button-small" data-action="answer" data-id="${esc(floatingInvite.id)}" data-accept="1">Aceitar e entrar</button><button class="button button-secondary button-small" data-action="answer" data-id="${esc(floatingInvite.id)}" data-accept="0">Agora não</button></div></aside>`);
    if (next?.room?.endReason === 'creator_left' && next.room.status === 'finished') app.insertAdjacentHTML('beforeend', `<aside class="floating-invite creator-ended-balloon" role="status" aria-live="assertive"><span class="eyebrow">Partida encerrada</span><strong>O líder ${esc(next.room.endedBy || 'da partida')} encerrou a partida.</strong><small>Voltando ao início em 5 segundos…</small></aside>`);
    if (introTimer && Date.now() < introTimer) app.insertAdjacentHTML('beforeend', `<div class="room-intro-overlay" role="status"><img src="images/Domin%C3%B3%20no%20clube%20secreto.png" alt="Clube secreto de domin?"><span>A partida vai come?ar</span></div>`);
    else if (introTimer) introTimer = null;
    if (!replay && next?.room?.status === 'finished' && !next.room.endReason && !app.querySelector('.result-overlay')) { app.insertAdjacentHTML('beforeend', resultOverlay(next.room)); displayResultImage(next.room); }
    if (!replay && next?.room) {
      applyBatidaHighlight(next.room);
      renderVoiceControl(next.room);
      applyTeamIndicators(next.room);
    }
    if (focusKey) {
      const replacement = app.querySelector(`[data-preserve="${CSS.escape(focusKey)}"]`);
      if (replacement) {
        if (focusValue !== undefined) replacement.value = focusValue;
        replacement.focus({ preventScroll: true });
        if (selection !== null && replacement.setSelectionRange) replacement.setSelectionRange(selection, selection);
      }
    }
    layoutBoard();
  }
  function renderHome(state) {
    const name = state?.player?.name || '';
    const stats = state?.player?.stats || {};
    const openRooms = state?.openRooms || [];
    const publicRooms = state?.publicRooms || [];
    const recentResults = state?.recentResults || [];
    return `<section class="screen home-screen"><div class="home-layout">
      <div class="home-copy">
        <div class="eyebrow">A mesa está posta</div>
        <h1 class="display-title">Estratégia, parceria<br>e uma boa partida.</h1>
        <p class="subtle">Monte sua dupla, leia as pontas e jogue no seu ritmo. Chame amigos para a mesa ou enfrente três bots com estilos próprios.</p>
        <div class="hero-dominoes" aria-hidden="true">${tileMarkup(6, 6)}${tileMarkup(3, 5)}${tileMarkup(1, 4)}${tileMarkup(0, 2)}</div>
        <div class="feature-row"><span class="feature-chip">♧ Duplas frente a frente</span><span class="feature-chip">♧ Partidas com amigos</span><span class="feature-chip">♧ Ranking salvo</span></div>
      </div>
      <section class="panel entry-panel" aria-label="Entrar no jogo">
        <div class="eyebrow">Bem-vindo à mesa</div>
        <h2 class="panel-heading">${name ? `Olá, ${esc(name)}.` : 'Como podemos chamar você?'}</h2>
        <p class="panel-description">${name ? `Seu placar: ${stats.wins || 0} vitórias · ${stats.losses || 0} derrotas · ${stats.matches || 0} partidas · ${stats.points || 0} pontos.` : 'Escolha seu nome e o tipo de partida para começar.'}</p>
        <label class="field-label" for="player-name">Seu nome</label>
        <input id="player-name" class="text-input" data-field="name" data-preserve="name" maxlength="24" autocomplete="nickname" placeholder="Ex.: João" value="${esc(name)}">
        <div class="form-grid">
          <div><label class="field-label" for="target-score">Pontos para vencer</label><select class="select-input" id="target-score" data-field="score" data-preserve="score">${[1, 2, 3, 4, 6, 8, 10, 12, 15, 20, 25, 30].map(n => `<option value="${n}" ${n === 6 ? 'selected' : ''}>${n} pontos</option>`).join('')}</select><p class="field-help">O padrão da mesa é 6.</p></div>
          <div><label class="field-label" for="game-mode">Sua partida</label><div id="game-mode" class="field-help" style="padding-top:9px">Escolha abaixo.</div></div>
        </div>
        <div class="mode-actions"><button class="button button-primary" data-action="solo">♟ Jogar contra bots</button><button class="button button-secondary" data-action="create-room">♧ Criar sala</button></div>
        <button class="button rooms-button full-width" data-action="show-rooms"><span class="rooms-button-icon" aria-hidden="true">♧</span>Salas abertas<span class="rooms-count">${publicRooms.length}</span></button>
        <button class="button button-secondary settings-entry" data-action="settings">⚙ Configurações</button>
      </section>
    </div>
    ${openRooms.length ? `<section class="panel online-room-panel" aria-label="Mesas com jogadores online"><div class="online-room-heading"><div><div class="eyebrow">Jogue com a comunidade</div><h2 class="panel-heading">Mesas com jogadores online</h2><p class="panel-description">Entre em uma partida em andamento e jogue junto.</p></div><span class="online-count">● ${openRooms.length} ${openRooms.length === 1 ? 'mesa aberta' : 'mesas abertas'}</span></div><div class="open-room-list">${openRooms.map(room => `<article class="open-room-card"><div class="open-room-info"><strong>● ${room.onlinePlayers.map(player => esc(player)).join(' · ')} ${room.onlinePlayers.length === 1 ? 'está online' : 'estão online'}</strong><small>Rodada ${room.roundNumber} · ${room.score[0]} × ${room.score[1]} · ${room.openSeats} ${room.openSeats === 1 ? 'vaga para jogador' : 'vagas para jogadores'}</small></div><button class="button button-primary button-small" data-action="join-room" data-id="${esc(room.id)}">Jogar junto</button></article>`).join('')}</div></section>` : ''}
    <section class="panel online-room-panel" id="public-rooms" aria-label="Salas aguardando jogadores"><div class="online-room-heading"><div><div class="eyebrow">Partidas para começar</div><h2 class="panel-heading">Salas abertas</h2><p class="panel-description">Entre em uma sala. Até quatro pessoas podem jogar, com bots para completar a mesa.</p></div><span class="online-count">● ${publicRooms.length} ${publicRooms.length === 1 ? 'sala aberta' : 'salas abertas'}</span></div><div class="open-room-list">${publicRooms.length ? publicRooms.map(room => `<article class="open-room-card"><div class="open-room-info"><strong>${room.players.map(player => esc(player)).join(' · ')}</strong><small>${room.playerCount}/${room.targetHumans} jogadores · ${room.openSeats} ${room.openSeats === 1 ? 'vaga' : 'vagas'} · ${room.targetScore} pontos</small></div><button class="button button-primary button-small" data-action="join-public-room" data-id="${esc(room.id)}">Entrar na sala</button></article>`).join('') : '<div class="empty-state">Nenhuma sala aberta agora.</div>'}</div></section>
    <section class="panel home-history-panel"><div class="online-room-heading"><div><div class="eyebrow">Suas partidas</div><h2 class="panel-heading">Últimas partidas</h2><p class="panel-description">Escolha uma partida para assistir à reprise.</p></div></div><div class="recent-list">${renderRecent(recentResults)}</div></section>
    </section>`;
  }
  function renderSettings() {
    return `<section class="screen settings-screen"><div class="settings-panel panel"><div class="eyebrow">Preferências da partida</div><h1 class="panel-heading">Configurações</h1><p class="panel-description">Ative as narrações em voz neural Antônio.</p>
      <label class="voice-setting"><input type="checkbox" data-voice-setting="botThought" ${voiceSettings.botThought ? 'checked' : ''}><span><strong>Pensamento do bot</strong><small>Ouve quando o bot começa a pensar e a estratégia da jogada que ele fizer.</small></span></label>
      <label class="voice-setting"><input type="checkbox" data-voice-setting="gameTips" ${voiceSettings.gameTips ? 'checked' : ''}><span><strong>Dicas de jogo</strong><small>Ouve uma sugestão na sua vez, com o motivo estratégico.</small></span></label>
      <button class="button button-secondary settings-back" data-action="settings-back">Voltar</button>
    </div></section>`;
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
        <div class="inline-settings"><div><label class="field-label" for="human-count">Jogadores humanos</label><select class="select-input" id="human-count" data-preserve="humans">${[2, 3, 4].map(n => `<option value="${n}" ${n === target ? 'selected' : ''}>${n} jogadores</option>`).join('')}</select></div><div><label class="field-label" for="lobby-score">Pontos para vencer</label><select class="select-input" id="lobby-score" data-preserve="lobby-score">${[1, 2, 3, 4, 6, 8, 10, 12, 15, 20, 25, 30].map(n => `<option value="${n}" ${n === score ? 'selected' : ''}>${n} pontos</option>`).join('')}</select></div></div>
        <div class="player-list">${available.length ? available.map(player => `<div class="player-row"><div class="player-identity"><span class="avatar">${initials(player.name)}</span><div><div class="player-name">${esc(player.name)}</div><div class="player-meta">${player.stats?.wins || 0} vitórias · ${player.stats?.matches || 0} partidas</div></div></div><button class="button button-secondary button-small" data-action="invite" data-id="${esc(player.id)}">Convidar</button></div>`).join('') : `<div class="empty-state">Ninguém disponível por enquanto.<br>Deixe esta tela aberta e convide alguém quando aparecer.</div>`}</div>
        <section class="open-rooms"><div class="open-rooms-heading"><h3>Partidas abertas</h3><span>${openRooms.length} ${openRooms.length === 1 ? 'partida' : 'partidas'}</span></div><div class="open-room-list">${openRooms.length ? openRooms.map(room => `<article class="open-room-card"><div class="open-room-info"><strong>${room.players.map(name => esc(name)).join(' · ')}</strong><small>Rodada ${room.roundNumber} · ${room.score[0]} × ${room.score[1]} · ${room.openSeats} ${room.openSeats === 1 ? 'vaga' : 'vagas'} de bot</small></div><button class="button button-primary button-small" data-action="join-room" data-id="${esc(room.id)}">Entrar</button></article>`).join('') : '<div class="empty-state">Nenhuma partida com vaga de bot no momento.</div>'}</div></section>
      </section><aside class="lobby-side"><section class="panel side-panel"><div class="section-label">Seu desempenho</div>${renderRanking(state.ranking, state.player.id)}</section><section class="panel side-panel"><div class="section-label">Últimas partidas</div><div class="recent-list">${renderRecent(state.recentResults)}</div></section>${outgoing.length ? `<section class="panel side-panel"><div class="section-label">Convites enviados</div>${outgoing.map(item => `<div class="outgoing-note">Aguardando <strong>${esc(item.toName)}</strong>…</div>`).join('')}</section>` : ''}</aside></div>
    </section>`;
  }
  function renderRanking(ranking, ownId) {
    if (!ranking?.length) return '<div class="empty-state">O ranking aparece depois das primeiras partidas.</div>';
    return `<div class="ranking-list">${ranking.slice(0, 8).map((player, index) => `<div class="rank-row"><span class="rank-position">${String(index + 1).padStart(2, '0')}</span><span>${esc(player.name)}${player.id === ownId ? ' <small>(você)</small>' : ''}</span><span class="rank-wins">${player.wins}V · ${player.losses}D · ${player.draws}E<br>${player.points} pts</span></div>`).join('')}</div><p class="field-help">V vitórias · D derrotas · E empates. Ordenado por vitórias e pontos.</p>`;
  }
  function renderRecent(results) {
    if (!results?.length) return '<div class="empty-state">Ainda não há resultados registrados.</div>';
    return results.map(result => `<button type="button" class="recent-row recent-replay" data-action="open-replay" data-id="${esc(result.id || '')}"><strong>${result.winnerTeam === null ? 'Empate' : `Equipe ${result.winnerTeam === 0 ? 'A' : 'B'} venceu`}</strong> · ${result.score?.[0] ?? 0} × ${result.score?.[1] ?? 0}<br>${new Date((result.endedAt || 0) * 1000).toLocaleDateString('pt-BR')} <span>· Ver reprise ›</span></button>`).join('');
  }
  function renderReplay() {
    const round = replay.rounds[replay.roundIndex];
    const allRoundEvents = round?.events || [];
    const events = allRoundEvents.slice(0, replay.eventIndex);
    const replayScore = [0, 0];
    replay.rounds.slice(0, replay.roundIndex + 1).forEach((item, index) => {
      const roundEvents = index === replay.roundIndex ? events : (item.events || []);
      for (const event of roundEvents) {
        const result = event.type === 'round_end' ? event.result : null;
        if (result && (result.winnerTeam === 0 || result.winnerTeam === 1)) {
          replayScore[result.winnerTeam] += Number(result.points) || 0;
        }
      }
    });
    const board = [];
    let left = null, right = null, anchor = '';
    const players = [...replay.players];
    for (const event of events) {
      if (event.type !== 'play' || !event.tile) continue;
      const tile = event.tile;
      let oriented;
      if (!board.length) { oriented = [tile.a, tile.b]; left = tile.a; right = tile.b; anchor = tile.key; }
      else if (event.side === 'left') { oriented = tile.a === left ? [tile.b, tile.a] : [tile.a, tile.b]; left = oriented[0]; }
      else { oriented = tile.a === right ? [tile.a, tile.b] : [tile.b, tile.a]; right = oriented[1]; }
      const entry = { tile, oriented, name: players[event.seat]?.name || 'Jogador' };
      if (board.length && event.side === 'left') board.unshift(entry); else board.push(entry);
    }
    const last = [...events].reverse().find(event => event.type === 'play' || event.type === 'pass') || null;
    const seats = players.map((player, seat) => ({ ...player, seat, team: player.team ?? seat % 2, isYou: false, isTurn: !!last && last.seat === seat, isThinking: !!last && last.seat === seat, passed: !!last && last.seat === seat && last.type === 'pass', handCount: 0 }));
    const room = { mySeat: 0, status: 'replay', seats };
    const name = players[last?.seat]?.name || 'Jogador';
    const description = !last ? 'Aguardando a primeira jogada.' : last.type === 'pass' ? `${esc(name)} passou a vez.` : `${esc(name)} jogou ${last.tile.a}|${last.tile.b} à ${last.side === 'left' ? 'esquerda' : 'direita'}.`;
    return `<div class="game-layout"><section class="screen game-screen"><div class="replay-heading"><div><span class="eyebrow">Reprise da partida</span><h2 class="display-title">Rodada ${round?.number || 1}</h2><div class="replay-score" aria-live="polite">Placar · Equipe A ${replayScore[0]} × ${replayScore[1]} Equipe B</div></div><button class="button button-secondary" data-action="close-replay">Voltar ao histórico</button></div><nav class="replay-rounds" aria-label="Selecionar rodada">${replay.rounds.map((item, index) => `<button type="button" class="button button-small ${index === replay.roundIndex ? 'button-primary' : 'button-secondary'}" data-action="replay-round" data-round-index="${index}">${item.number || index + 1}</button>`).join('')}</nav><button type="button" class="button button-secondary button-small" data-action="share-round" data-round="${round?.number || 1}">Compartilhar esta rodada</button><div class="game-table" aria-label="Reprise da mesa de dominó">${seats.map(seat => seatMarkup(seat, room)).join('')}<div class="table-seat center"><div class="board-zone"><div class="board-pieces" data-round="replay:${esc(replay.id)}:${round?.number}">${board.length ? board.map((entry, index) => boardTile(entry, index, entry.tile.key === last?.tile?.key, 0, board.length, entry.tile.key === anchor)).join('') : '<div class="board-empty">A reprise vai começar.</div>'}</div><div class="board-values"><span>↑ ${left ?? '—'}</span><span>${right ?? '—'} ↓</span></div></div></div></div><div class="game-bottom"><div class="event-strip" aria-live="polite">${description}</div><button class="button button-secondary button-small" data-action="restart-replay">Recomeçar</button></div><p class="replay-progress">${replay.done ? 'Reprise concluída' : 'Uma jogada por segundo'} · Rodada ${replay.roundIndex + 1} de ${replay.rounds.length}</p>${replay.done && replay.result ? `<div class="replay-result-panel">${replay.resultImageUrl ? `<img class="replay-result-image" src="${esc(replay.resultImageUrl)}" alt="Imagem dos vencedores da partida"><button type="button" class="button button-secondary button-small" data-action="download-replay-result">Baixar imagem</button>` : '<button type="button" class="button button-primary" data-action="replay-result-image">Mostrar imagem dos vencedores</button>'}</div>` : ''}</section></div>`;
  }
  function advanceReplay() {
    if (!replay) return;
    const events = replay.rounds[replay.roundIndex]?.events || [];
    const nextAction = events.findIndex((item, index) => index >= replay.eventIndex && (item.type === 'play' || item.type === 'pass'));
    if (nextAction >= 0) replay.eventIndex = nextAction + 1;
    else if (replay.eventIndex < events.length) replay.eventIndex = events.length;
    else if (replay.roundIndex + 1 < replay.rounds.length) { replay.roundIndex++; replay.eventIndex = 0; }
    else { replay.done = true; clearInterval(replayTimer); replayTimer = null; }
    render(current);
  }
  function startReplay() {
    clearInterval(replayTimer);
    replay.roundIndex = 0; replay.eventIndex = 0; replay.done = false;
    render(current);
    replayTimer = setInterval(advanceReplay, 1000);
  }
  function teamChoiceButtons(team, target = '') {
    return `<div class="team-choice"><button class="team-choice-a ${team === 0 ? 'selected' : ''}" data-action="team-choice" data-team="0" ${target}>A</button><button class="team-choice-b ${team === 1 ? 'selected' : ''}" data-action="team-choice" data-team="1" ${target}>B</button></div>`;
  }
  function waitingSeatMarkup(seat, isCreator) {
    const disabled = !seat.isYou && !isCreator ? 'disabled' : '';
    const controls = teamChoiceButtons(seat.team, `data-member-id="${esc(seat.playerId)}" ${disabled}`);
    return `<div class="seat-card ${seat.team === 0 ? 'team-one' : 'team-two'}"><span class="seat-icon">♟</span><div class="seat-detail"><strong>${esc(seat.name)}</strong>${seat.isYou ? '<small>Você</small>' : ''}</div>${controls}<span class="presence-dot ${seat.online ? 'online' : ''}"></span></div>`;
  }
  function waitingBotMarkup(index, humanCount, room, isCreator) {
    const team = room.botTeams?.[index] ?? ((humanCount + index) % 2);
    const controls = teamChoiceButtons(team, `data-bot-index="${index}" ${isCreator ? '' : 'disabled'}`);
    return `<div class="seat-card bot-seat-card ${team === 0 ? 'team-one' : 'team-two'}"><span class="seat-icon">✦</span><div class="seat-detail"><strong>Bot ${index + 1}</strong></div>${controls}<span class="presence-dot online"></span></div>`;
  }
  function renderWaiting(state) {
    const room = state.room;
    const available = state.availablePlayers || [];
    const isCreator = room.ownerId === state.player.id;
    const hasHumanSeats = room.openSeats > 0;
    const hasTableSeats = room.humanCount + room.botCount < 4;
    const heading = hasHumanSeats ? 'A mesa está quase completa.' : 'A mesa está completa.';
    const statusText = isCreator
      ? (hasHumanSeats ? 'Aguarde outras pessoas ou inicie com bots nos lugares vazios.' : 'A sala atingiu o limite de jogadores humanos. Você pode iniciar a partida ou ajustar o bot.')
      : 'Aguarde o criador iniciar a partida.';
    return `<section class="screen waiting-layout"><div class="screen-heading"><div><div class="eyebrow">Sala aberta</div><h1 class="display-title">${heading}</h1><p class="subtle">${room.humanCount} de ${room.targetHumans} jogadores na sala. ${statusText}</p></div></div>
      <section class="panel waiting-panel"><div style="display:flex;align-items:center;justify-content:space-between;gap:12px"><div><h2 class="panel-heading">Jogadores na sala</h2><p class="panel-description" style="margin-bottom:0">${isCreator ? 'Escolha as equipes dos jogadores e dos bots.' : 'O criador pode escolher as equipes.'}</p></div><span class="online-count">${room.humanCount}/${room.targetHumans}</span></div><div class="seat-grid">${room.seats.filter(seat => seat.type === 'human').map(seat => waitingSeatMarkup(seat, isCreator)).join('')}${Array.from({ length: room.botCount || 0 }, (_, index) => waitingBotMarkup(index, room.humanCount, room, isCreator)).join('')}</div>
      ${hasHumanSeats ? `<div class="section-label">Convidar para esta sala</div><div class="player-list">${available.length ? available.map(player => `<div class="player-row"><div class="player-identity"><span class="avatar">${initials(player.name)}</span><div><div class="player-name">${esc(player.name)}</div><div class="player-meta">${player.stats?.wins || 0} vitórias</div></div></div><button class="button button-secondary button-small" data-action="invite" data-id="${esc(player.id)}">Convidar</button></div>`).join('') : '<div class="empty-state">Nenhum outro jogador online agora.</div>'}</div>` : ''}
      ${state.incomingInvites?.length ? `<div class="section-label" style="margin-top:18px">Convites recebidos</div><div class="invite-list">${state.incomingInvites.map(inviteCard).join('')}</div>` : ''}
      <div class="bot-adjust"><span>Bots na partida: <strong>${room.botCount}</strong>${isCreator ? '' : ' · só o criador pode alterar'}</span><button class="button button-small" aria-label="Remover bot" data-action="bots-minus" ${!isCreator || room.botCount <= 0 ? 'disabled' : ''}>−</button><button class="button button-small" aria-label="Adicionar bot" data-action="bots-plus" ${!isCreator || !hasTableSeats ? 'disabled' : ''}>+</button></div>
      <div class="waiting-actions"><span class="waiting-note">A sala vence com ${room.targetScore} pontos. ${room.openSeats} vaga(s) humana(s) disponível(is).</span><div class="waiting-action-buttons"><button class="button button-secondary" data-action="leave-room">Sair e voltar ao início</button>${isCreator ? '<button class="button button-primary" data-action="start-room">Iniciar partida</button>' : ''}</div></div></section>
    </section>`;
  }
  function seatMarkup(seat, room) {
    const relative = (seat.seat - room.mySeat + 4) % 4;
    const position = ['bottom', 'right', 'top', 'left'][relative];
    const currentTurn = room.status === 'playing' && seat.isTurn;
    const remaining = Math.max(0, Number(seat.handCount) || 0);
    const revealedHand = room.revealedHands?.[seat.seat] || null;
    const isRevealed = Array.isArray(revealedHand);
    const highlightReveal = isRevealed && Number(room.revealUntil) * 1000 > Date.now();
    const revealedTiles = isRevealed ? `<div class="revealed-hand" role="group" aria-label="Pedras restantes de ${esc(seat.name)}">${revealedHand.map(tile => tileMarkup(tile.a, tile.b, `revealed-tile ${highlightReveal ? 'revealed-highlight' : ''}`)).join('')}</div>` : '';
    const teamLabel = `Equipe ${seat.team === 0 ? 'A' : 'B'}`;
    const turnDetail = seat.passed ? '<small>Passou a vez</small>' : currentTurn && seat.turnDeadline
      ? `<small class="bot-thinking"><span class="bot-countdown" data-deadline="${Number(seat.turnDeadline)}">${seat.type === 'bot' ? 5 : 30}</span>s</small>`
      : currentTurn
        ? '<small class="bot-thinking">0s</small>'
        : seat.isYou ? '' : `<small>${teamLabel}</small>`;
    return `<div class="table-seat ${position} ${seat.isYou ? 'you-seat' : ''} ${seat.type === 'bot' && !seat.isYou ? 'bot-seat' : ''} ${seat.isThinking ? 'thinking' : ''} ${seat.passed ? 'replay-passed' : ''} ${currentTurn ? 'current-turn' : ''} ${isRevealed ? 'revealed-seat' : ''}" data-seat="${seat.seat}" data-team="${seat.team}"><div class="seat-badge ${currentTurn ? 'current' : ''}"><span class="seat-label"><strong>${esc(seat.name)}${seat.isYou ? ' (você)' : ''}</strong>${turnDetail}</span></div>${revealedTiles}</div>`;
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
    const position = ['bottom', 'right', 'top', 'left'][relative];
    const count = Math.max(0, Number(seat.handCount) || 0);
    if (!count) return '';
    const label = `${seat.name}: ${count} ${count === 1 ? 'pedra restante' : 'pedras restantes'}`;
    return `<div class="table-count-marker ${position}${seat.isTurn || seat.isThinking ? ' active' : ''}" role="img" aria-label="${esc(label)}">${Array.from({ length: count }, () => '<i class="count-rect" aria-hidden="true"></i>').join('')}</div>`;
  }
  function boardTile(entry, index, arriving, shuffleElapsed = 0, tileCount = 1, isAnchor = false) {
    const [a, b] = entry.oriented || [entry.tile.a, entry.tile.b];
    const stagger = tileCount > 1 ? Math.round(index * 1400 / (tileCount - 1)) : 0;
    const shuffleOffset = index * 47 % 13;
    return `<div class="board-domino vertical ${isAnchor ? 'opening-anchor' : ''} ${arriving ? 'arriving' : ''}" data-key="${esc(entry.tile.key)}" style="--delay:${Math.min(index, 12) * .018}s;--shuffle-delay:calc(-${shuffleElapsed}ms + ${stagger}ms);--shuffle-duration:${5000 - stagger}ms;--shuffle-x:${(shuffleOffset - 6) * 7}px;--shuffle-y:${((index * 31) % 9 - 4) * 6}px;--shuffle-rotate:${(index * 19) % 71 - 35}deg" title="${esc(entry.name)} jogou ${entry.tile.a}|${entry.tile.b}" aria-label="Pedra ${entry.tile.a} e ${entry.tile.b}, jogada por ${esc(entry.name)}">${tileMarkup(a, b)}</div>`;
  }
  function layoutBoard() {
    const pieces = app.querySelector('.board-pieces');
    if (!pieces) return;
    if (pieces.dataset.round !== lastBoardRoundKey) {
      lastBoardRoundKey = pieces.dataset.round || '';
      lastBoardSignature = '';
      lastBoardAnchorKey = '';
      lastBoardAnchorLeft = 0;
      lastBoardAnchorTop = 0;
      lastBoardLayoutWidth = 0;
      lastBoardLayoutHeight = 0;
      lastBoardLayoutCell = 0;
      boardScrollLeft = 0;
      boardScrollTop = 0;
    }
    const tiles = [...pieces.querySelectorAll('.board-domino')];
    const mobile = window.matchMedia('(max-width: 560px)').matches;
    const gap = mobile ? 2 : 3;
    const edgeInset = mobile ? 42 : 30;
    const viewportWidth = Math.max(pieces.clientWidth, 64);
    // Keep the dorme pieces exactly the same size as tiles on the board.
    const cell = mobile ? Math.max(16, Math.min(34, Math.floor((viewportWidth / 2 - edgeInset - gap * 2) / 4))) : 44;
    const reservedTop = 0;
    pieces.style.setProperty('--board-cell', `${cell}px`);
    pieces.closest('.game-table')?.querySelector('.dorme-tiles')?.style.setProperty('--board-cell', `${cell}px`);
    if (!tiles.length) return;
    const signature = tiles.map(tile => tile.dataset.key || '').join('|');
    const boardChanged = signature !== lastBoardSignature;
    const oldFirstKey = lastBoardSignature.split('|')[0];
    const newFirstKey = tiles[0].dataset.key || '';
    const anchorIndex = Math.max(0, tiles.findIndex(tile => tile.classList.contains('opening-anchor')));
    const anchorKey = tiles[anchorIndex].dataset.key || '';
    const anchorChanged = !!lastBoardAnchorKey && anchorKey !== lastBoardAnchorKey;
    const oldAnchorViewportLeft = lastBoardAnchorLeft - boardScrollLeft;
    const oldAnchorViewportTop = lastBoardAnchorTop - boardScrollTop;
    lastBoardSignature = signature;
    lastBoardAnchorKey = anchorKey;

    const viewportHeight = Math.max(pieces.clientHeight - reservedTop, cell * 2);
    const layoutChanged = lastBoardLayoutWidth > 0
      && (viewportWidth !== lastBoardLayoutWidth || viewportHeight !== lastBoardLayoutHeight || cell !== lastBoardLayoutCell);
    lastBoardLayoutWidth = viewportWidth;
    lastBoardLayoutHeight = viewportHeight;
    lastBoardLayoutCell = cell;

    const sizes = tiles.map(tile => {
      const isDouble = !!tile.querySelector('.domino.double-domino');
      return {
        width: isDouble ? cell : cell * 2,
        height: isDouble ? cell * 2 : cell,
      };
    });
    const anchorSize = sizes[anchorIndex];
    const maxTileHeight = cell * 2;
    const maxTileWidth = Math.max(...sizes.map(size => size.width));
    const edgePadding = Math.max(2, Math.min(edgeInset, (viewportWidth - maxTileWidth) / 2));
    const leftBound = edgePadding;
    const rightBound = viewportWidth - edgePadding;
    const anchorLeft = Math.max(leftBound, Math.min(
      Math.round((viewportWidth - anchorSize.width) / 2),
      rightBound - anchorSize.width
    ));
    const positions = new Array(tiles.length);
    const rows = new Array(tiles.length).fill(0);
    const rowStep = maxTileHeight + gap;
    const packSide = (indices, initialDirection) => {
      let row = 0;
      let direction = initialDirection;
      let cursor = direction > 0 ? anchorLeft + anchorSize.width + gap : anchorLeft - gap;
      indices.forEach(index => {
        const width = sizes[index].width;
        let left = direction > 0 ? cursor : cursor - width;
        // Leave room for the next tile to connect the two rows at the turn.
        const turnSpace = cell + gap;
        const reachesEdge = direction > 0
          ? left + width + turnSpace > rightBound
          : left - turnSpace < leftBound;
        if (reachesEdge) {
          left = direction > 0 ? cursor : cursor - cell;
          positions[index] = Math.max(leftBound, Math.min(left, rightBound - cell));
          rows[index] = row + 0.5;
          sizes[index] = { width: cell, height: cell * 2 };
          row++;
          direction = -direction;
          cursor = direction > 0 ? positions[index] + cell + gap : positions[index] - gap;
          return;
        }
        positions[index] = Math.max(leftBound, Math.min(left, rightBound - width));
        rows[index] = row;
        cursor = direction > 0 ? positions[index] + width + gap : positions[index] - gap;
      });
      return row;
    };
    const leftRows = packSide(
      Array.from({ length: anchorIndex }, (_, offset) => anchorIndex - offset - 1),
      -1
    );
    const rightRows = packSide(
      Array.from({ length: tiles.length - anchorIndex - 1 }, (_, offset) => anchorIndex + offset + 1),
      1
    );
    positions[anchorIndex] = anchorLeft;
    const topPadding = Math.max(edgePadding, viewportHeight / 2 - leftRows * rowStep - maxTileHeight / 2);
    const bottomPadding = Math.max(edgePadding, viewportHeight / 2 - rightRows * rowStep - maxTileHeight / 2);
    const centerY = topPadding + leftRows * rowStep + maxTileHeight / 2;
    const canvasWidth = viewportWidth;
    const canvasHeight = Math.max(
      viewportHeight,
      Math.ceil(topPadding + (leftRows + rightRows) * rowStep + maxTileHeight + bottomPadding)
    );
    if (mobile) {
      const centerSeat = pieces.closest('.game-table')?.querySelector('.table-seat.center');
      if (centerSeat) centerSeat.style.setProperty('--board-content-height', `${canvasHeight + reservedTop}px`);
    }
    let canvas = pieces.querySelector('.board-canvas');
    if (!canvas) {
      canvas = document.createElement('div');
      canvas.className = 'board-canvas';
      pieces.replaceChildren(canvas);
    } else {
      canvas.replaceChildren();
    }
    tiles.forEach((tile, index) => {
      const row = rows[index];
      const tileCenterY = index === anchorIndex
        ? centerY
        : index < anchorIndex
          ? centerY - row * rowStep
          : centerY + row * rowStep;
      tile.style.left = positions[index] + 'px';
      tile.style.top = Math.round(tileCenterY - sizes[index].height / 2) + 'px';
      tile.classList.toggle('vertical', sizes[index].width === cell);
      tile.classList.toggle('reverse', index !== anchorIndex && row % 2 === 1);
      canvas.appendChild(tile);
    });
    canvas.style.width = canvasWidth + 'px';
    canvas.style.height = canvasHeight + 'px';
    canvas.style.setProperty('--board-cell', cell + 'px');
    pieces.classList.add('chain-layout');
    pieces.classList.remove('mobile-chain');
    if (!pieces.dataset.scrollTracked) {
      pieces.addEventListener('scroll', () => {
        boardScrollLeft = pieces.scrollLeft;
        boardScrollTop = pieces.scrollTop;
      }, { passive: true });
      pieces.dataset.scrollTracked = 'true';
    }

    if (boardChanged) {
      const anchorCentered = anchorLeft + anchorSize.width / 2 - viewportWidth / 2;
      const desiredScrollLeft = anchorChanged || !oldFirstKey
        ? anchorCentered
        : newFirstKey !== oldFirstKey
          ? anchorLeft - oldAnchorViewportLeft
          : boardScrollLeft;
      const desiredScrollTop = anchorChanged || !oldFirstKey
        ? centerY - viewportHeight / 2
        : newFirstKey !== oldFirstKey
          ? centerY - oldAnchorViewportTop
          : boardScrollTop;
      pieces.scrollLeft = Math.max(0, desiredScrollLeft);
      pieces.scrollTop = Math.max(0, desiredScrollTop);
    } else if (layoutChanged) {
      pieces.scrollLeft = Math.max(0, anchorLeft + anchorSize.width / 2 - viewportWidth / 2);
      pieces.scrollTop = Math.max(0, centerY - viewportHeight / 2);
    } else {
      pieces.scrollLeft = boardScrollLeft;
      pieces.scrollTop = boardScrollTop;
    }
    boardScrollLeft = pieces.scrollLeft;
    boardScrollTop = pieces.scrollTop;
    lastBoardAnchorLeft = anchorLeft;
    lastBoardAnchorTop = centerY;
  }
  function getEndAction(side, room) {
    if (!selectedTile || !room.legalOptions?.[selectedTile]?.includes(side)) return '';
    const label = side === 'left' ? '← Jogar à esquerda' : 'Jogar à direita →';
    return `<button class="button button-warm end-drop" data-action="play-side" data-side="${side}">${label}</button>`;
  }
  function roundMessage(room) {
    const result = room.roundResult;
    if (!result) return '';
    let detail = result.reason === 'fechamento'
      ? result.winnerTeam === null
        ? 'Empate no fechamento. Ninguém pontua; o desempate abre com 12–12.'
        : `Fechamento: Equipe ${result.winnerTeam === 0 ? 'A' : 'B'} venceu pelo menor total individual da equipe e marcou ${result.points} ${result.points === 1 ? 'ponto' : 'pontos'}. As pedras restantes foram reveladas.`
      : result.winnerTeam === null
        ? 'Rodada empatada. Nova distribuição em instantes.'
        : `Equipe ${result.winnerTeam === 0 ? 'A' : 'B'} marcou ${result.points} ${result.points === 1 ? 'ponto' : 'pontos'} na ${esc(result.kind)}. As pedras restantes foram reveladas.`;
    if (result.lowestHandTotals) detail += ` Menor mão individual por equipe: A ${result.lowestHandTotals[0]} | B ${result.lowestHandTotals[1]} pontos.`;
    if (result.playerPipTotals) detail += ` Mãos: ${room.seats.map((seat, index) => `${esc(seat.name)} ${result.playerPipTotals[index]}`).join(' · ')} pontos.`;
    if (result.pipTotals) detail += ` Soma das pedras: Equipe A ${result.pipTotals[0]} · Equipe B ${result.pipTotals[1]} pontos.`;
    if (room.status === 'intermission') detail += ' Mesa parada por 10s; depois, embaralhamento para a nova rodada. ';
    return `<div class="round-banner ${room.status === 'intermission' ? 'intermission' : ''}">${detail}${room.status === 'intermission' ? `<br><small>Próxima rodada em ${room.nextRoundIn || 0}s · placar ${room.score[0]} × ${room.score[1]}</small>` : ''}</div>`;
  }
  function eventSummary(room) {
    const event = [...(room.events || [])].reverse().find(item => item.type === 'play' || item.type === 'pass');
    if (!event) return 'A primeira pedra define a rodada.';
    const team = room.seats?.find(seat => seat.seat === event.seat)?.team;
    const teamName = team === undefined ? '' : ` · Equipe ${team === 0 ? 'A' : 'B'}`;
    if (event.type === 'pass') return `<strong>${esc(event.name)}</strong>${teamName} passou a vez.`;
    return `<strong>${esc(event.name)}</strong>${teamName} jogou ${event.tile.a}|${event.tile.b} à ${event.side === 'left' ? 'esquerda' : 'direita'}.`;
  }
  async function createResultImage(room) {
    const img = new Image();
    img.src = 'images/Painel%20de%20resultados%20Domin%C3%B3%20em%20verde%20esmeralda.png';
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d');
    const w = canvas.width, h = canvas.height;
    ctx.drawImage(img, 0, 0);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const winners = room.seats.filter(seat => room.winnerTeam === null || seat.team === room.winnerTeam).map(seat => seat.name).join('  |  ');
    const losers = room.seats.filter(seat => room.winnerTeam !== null && seat.team !== room.winnerTeam).map(seat => seat.name).join('  |  ');
    ctx.fillStyle = '#ead099'; ctx.font = `bold ${Math.round(h * .065)}px sans-serif`;
    ctx.fillText(room.winnerTeam === null ? 'EMPATE' : 'EQUIPE VENCEDORA', w * .5, h * .31, w * .34);
    ctx.fillStyle = '#ffffff'; ctx.font = `bold ${Math.round(h * .08)}px sans-serif`;
    ctx.fillText(winners, w * .5, h * .43, w * .33);
    ctx.fillStyle = '#ead099'; ctx.font = `bold ${Math.round(h * .12)}px sans-serif`;
    ctx.fillText(`${room.score[0]}  -  ${room.score[1]}`, w * .5, h * .56, w * .30);
    if (losers) { ctx.fillStyle = '#d0dad2'; ctx.font = `${Math.round(h * .05)}px sans-serif`; ctx.fillText(`Equipe adversaria: ${losers}`, w * .5, h * .69, w * .35); }
    const finishedAt = Number(room.matchFinishedAt || Math.floor(Date.now() / 1000));
    const matchDate = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(finishedAt * 1000));
    ctx.fillStyle = '#ead099'; ctx.font = `${Math.round(h * .035)}px sans-serif`; ctx.fillText(matchDate, w * .5, h * .76, w * .32);
    return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Erro ao gerar imagem.')), 'image/png'));
  }
  function resultOverlay(room) {
    return `<div class="result-overlay" role="dialog" aria-modal="true" aria-label="Resultado da partida"><div class="result-dialog"><button type="button" class="result-close" data-action="close-result" aria-label="Fechar resultado" title="Fechar">&times;</button><img class="result-preview" alt="Resultado da partida"><div class="result-actions"><button class="button button-primary" data-action="share-result">Compartilhar no WhatsApp</button><button class="button button-secondary" data-action="download-result">Baixar imagem</button><button class="button button-secondary" data-action="leave-room">Voltar ao lobby</button></div></div></div>`;
  }
  async function displayResultImage(room) {
    const id = room.id;
    try {
      if (resultImageRoom !== id || !resultImage) { resultImage = await createResultImage(room); resultImageRoom = id; if (resultImageUrl) URL.revokeObjectURL(resultImageUrl); resultImageUrl = URL.createObjectURL(resultImage); }
      const preview = app.querySelector('.result-preview');
      if (preview && current?.room?.id === id) preview.src = resultImageUrl;
    } catch (_) { showToast('N?o foi poss?vel criar a imagem do resultado.'); }
  }
  function renderGame(state) {
    const room = state.room;
    const mySeat = room.mySeat;
    const myTeam = mySeat % 2;
    const sameScoreRoom = scoreSnapshot.roomId === room.id;
    const scoreAChanged = sameScoreRoom && scoreSnapshot.a !== room.score[0];
    const scoreBChanged = sameScoreRoom && scoreSnapshot.b !== room.score[1];
    scoreSnapshot = { roomId: room.id, a: room.score[0], b: room.score[1] };
    const roundKey = `${room.id}:${room.roundNumber || 1}`;
    const revealKey = room.roundResult?.reason === 'fechamento' ? roundKey : '';
    if (revealKey !== closingRevealKey) {
      clearTimeout(closingRevealTimer);
      closingRevealTimer = null;
      closingRevealKey = revealKey;
    }
    const revealRemaining = Number(room.revealUntil) * 1000 - Date.now();
    if (revealKey && revealRemaining > 0 && !closingRevealTimer) {
      closingRevealTimer = setTimeout(() => {
        closingRevealTimer = null;
        if (current?.room?.id === room.id && current.room.roundNumber === room.roundNumber
          && current.room.roundResult?.reason === 'fechamento') render(current);
      }, revealRemaining);
    }
    const dealing = animatedHandRound !== roundKey;
    const oldBoard = animatedBoardRound === roundKey ? previousBoardKeys : new Set();
    const arrivingKeys = new Set((room.board || []).filter(entry => !oldBoard.has(entry.tile.key)).map(entry => entry.tile.key));
    animatedHandRound = roundKey;
    animatedBoardRound = roundKey;
    previousBoardKeys = new Set((room.board || []).map(entry => entry.tile.key));
    const roundShuffleElapsed = Date.now() - roundShuffleStartedAt;
    const roundShuffleActive = room.status === 'intermission' && !!room.roundResult
      && roundShuffleKey === roundKey && roundShuffleElapsed >= 0 && roundShuffleElapsed < 5000;
    const shuffleElapsed = roundShuffleActive ? roundShuffleElapsed : 0;
    const isTurn = room.status === 'playing' && room.currentSeat === mySeat;
    const legal = room.legalOptions || {};
    const hand = room.ownHand || [];
    const handsRevealed = Array.isArray(room.revealedHands);
    if (selectedTile && !legal[selectedTile]) selectedTile = null;
    const handGif = name => `images/GIF do ChatGPT 16 de dez. de 2026, 17_47_${name}.gif`;
    const tableHands = `<div class="table-edge-hands top hand-pair" aria-hidden="true"><img class="top-hand-a" src="${handGif('27-2')}"><img class="top-hand-b" src="${handGif('33-7')}"></div>
      <div class="table-edge-hands right hand-pair cigarette-pair" aria-hidden="true"><img src="${handGif('33-7')}"><img src="${handGif('31-6')}"></div>
      <div class="table-edge-hands bottom hand-pair" aria-hidden="true"><img class="bottom-hand-a" src="${handGif('33-7')}"><img class="bottom-hand-b" src="${handGif('29-4')}"></div>
      <div class="table-edge-hands left hand-pair open-pair" aria-hidden="true"><img src="${handGif('33-7')}"><img src="${handGif('33-7')}"></div>`;
    const revealedDorme = Array.isArray(room.revealedDorme) ? room.revealedDorme : null;
    const dormeTotal = Math.max(0, Number(room.dormeCount) || revealedDorme?.length || 0);
    const dormeCount = Math.min(4, dormeTotal);
    const dormeDescription = revealedDorme
      ? `Dorme revelado: ${revealedDorme.map(tile => `${tile.a}|${tile.b}`).join(', ')}`
      : `Dorme: ${dormeTotal} ${dormeTotal === 1 ? 'pedra' : 'pedras'}`;
    const dormeTiles = `<div class="dorme-tiles${revealedDorme ? ' revealed' : ''}" role="img" aria-label="${esc(dormeDescription)}">${revealedDorme
      ? revealedDorme.slice(0, 4).map((tile, index) => `<span class="dorme-face-tile side-${index < 2 ? 'left' : 'right'}">${tileMarkup(tile.a, tile.b)}</span>`).join('')
      : Array.from({ length: dormeCount }, (_, index) => `<i class="dorme-tile side-${index < 2 ? 'left' : 'right'} back-${index % 2}" aria-hidden="true"></i>`).join('')}</div>`;
    const tableRevealClass = handsRevealed ? ' hands-revealed' : '';
    const otherSeats = room.seats.map(seat => seatMarkup(seat, room)).join('');
    const countMarkers = handsRevealed ? '' : room.seats.map(seat => handCountMarkerMarkup(seat, room)).join('');
    const board = room.board?.length ? room.board.map((entry, index) => boardTile(entry, index, arrivingKeys.has(entry.tile.key), shuffleElapsed, room.board.length, entry.tile.key === room.anchorTileKey)).join('') : `<div class="board-empty">A mesa espera a primeira pedra.<small>O maior carroção da rodada abre o jogo.</small></div>`;
    const handTiles = handsRevealed ? '' : hand.map((tile, index) => {
      const sides = legal[tile.key] || [];
      const legalClass = sides.length ? 'legal' : 'not-legal';
      const selectedClass = selectedTile === tile.key ? 'selected' : '';
      return `<button type="button" class="domino tile-hand ${dealing ? 'dealing' : ''} ${legalClass} ${selectedClass}" style="--index:${index}" draggable="${sides.length ? 'true' : 'false'}" data-key="${esc(tile.key)}" data-sides="${esc(sides.join(','))}" aria-label="Pedra ${tile.a} e ${tile.b}${sides.length ? ', disponível para jogar' : ', indisponível'}" title="${tile.a}|${tile.b}">${halfMarkup(tile.a)}${halfMarkup(tile.b)}</button>`;
    }).join('');
    const turnText = room.status === 'intermission' ? 'Preparando a próxima rodada…' : room.status === 'playing' ? (isTurn ? 'Sua vez de jogar' : `Vez de ${esc(room.seats[room.currentSeat]?.name || 'jogador')}`) : 'Partida encerrada';
    const passTile = isTurn && room.canPass
      ? '<button type="button" class="domino pass-tile" data-action="pass" aria-label="Tocar a vez" title="Tocar a vez"><span class="pass-tile-label">Tocar</span><span class="pass-tile-label">a vez</span></button>'
      : '';
    const turnSeat = room.seats[room.currentSeat];
    const sides = selectedTile ? legal[selectedTile] || [] : [];
    const possibleSides = [...new Set(Object.values(legal).flat())];
    const dropActions = isTurn ? (sides.length > 1 ? sides : possibleSides).map(side => {
      const label = selectedTile ? (side === 'left' ? '← Jogar à esquerda' : 'Jogar à direita →') : (side === 'left' ? '← Soltar na ponta esquerda' : 'Soltar na ponta direita →');
      return `<button class="button ${selectedTile ? 'button-warm' : 'button-secondary'} end-drop" data-action="play-side" data-side="${side}">${label}</button>`;
    }).join('') : '';
    const helper = room.status === 'intermission' ? `Rodada ${room.roundNumber} encerrada. O placar continua valendo para a partida.` : !isTurn ? 'Aguarde sua vez. Suas pedras ficam visíveis apenas para você.' : !Object.keys(legal).length ? 'Você não tem pedra compatível. Passe a vez.' : sides.length > 1 ? 'Escolha uma ponta ou arraste a pedra até ela.' : 'Clique numa pedra destacada ou arraste-a até uma ponta.';
    const resultPanel = room.status === 'finished' && (room.endReason || room.winnerTeam === null) ? `<div class="finish-panel"><div class="eyebrow">${room.endReason === 'creator_left' ? 'Partida encerrada · criador saiu' : 'Partida concluída'} · ${room.score[0]} × ${room.score[1]}</div><h2>${room.endReason === 'creator_left' ? `${esc(room.endedBy || 'O criador')} saiu. A partida foi encerrada para todos.` : room.winnerTeam === myTeam ? 'Boa partida — sua equipe venceu!' : room.winnerTeam === null ? 'A partida terminou empatada.' : 'Fim de jogo. Vamos para a próxima?'}</h2><p>${room.endReason === 'creator_left' ? 'A mesa foi fechada porque quem iniciou a partida saiu.' : room.winnerTeam === myTeam ? 'Seus pontos foram registrados no ranking.' : 'A pontuação da partida foi salva no histórico.'}</p><div class="finish-actions"><button class="button button-primary" data-action="leave-room">Voltar ao lobby</button></div></div>` : '';
    return `<div class="game-layout">${resultPanel}<section class="screen game-screen">
      <div class="game-topline"><div class="game-title-wrap"><h2 class="display-title">Placar da partida</h2><span class="round-label">Rodada ${room.roundNumber || 1}</span></div><div class="scoreboard" aria-label="Placar: Equipe A ${room.score[0]}, Equipe B ${room.score[1]}"><div class="score-team team-a"><span>Equipe A</span><strong>${room.score[0]}</strong></div><span class="score-separator">×</span><div class="score-team team-b"><span>Equipe B</span><strong>${room.score[1]}</strong></div></div></div>
      <div class="game-table${tableRevealClass}" aria-label="Mesa de dominó"><div class="table-hands-layer" aria-hidden="true">${tableHands}</div>${dormeTiles}${otherSeats}<div class="table-hand-counts" aria-label="Pedras restantes por jogador">${countMarkers}</div><div class="table-seat center"><div class="board-zone"><div class="board-pieces ${roundShuffleActive ? 'round-shuffling' : ''}" data-round="${esc(roundKey)}">${board}</div><div class="board-values"><span>↑ ${room.leftEnd === null ? '—' : room.leftEnd}</span><span>${room.rightEnd === null ? '—' : room.rightEnd} ↓</span></div></div>${dropActions ? `<div class="side-actions">${dropActions}</div>` : ''}</div></div>
      ${room.roundResult && (room.status !== 'finished' || room.roundResult.reason === 'fechamento') ? roundMessage(room) : ''}
      ${handsRevealed ? '' : `<section class="hand-area"><div class="hand-heading"><strong>Sua mão</strong><span>${hand.length} ${hand.length === 1 ? 'pedra' : 'pedras'}</span></div><div class="hand">${passTile}${handTiles || '<span class="subtle">Você bateu nesta rodada.</span>'}</div><div class="hand-help">${esc(helper)}</div></section>`}
      <div class="game-bottom"><div class="event-strip">${eventSummary(room)}</div>${room.status === 'finished' ? '' : '<button class="button button-danger button-small" data-action="abandon">Abandonar partida</button>'}</div>
    </section></div>`;
  }

  app.addEventListener('click', async (event) => {
    unlockAudio();
    const tileButton = event.target.closest('.tile-hand');
    if (tileButton) {
      const key = tileButton.dataset.key;
      const sides = (tileButton.dataset.sides || '').split(',').filter(Boolean);
      if (!current?.room || !sides.length || current.room.status !== 'playing' || current.room.currentSeat !== current.room.mySeat) return;
      if (sides.length === 1) await perform('play', { tileKey: key, side: sides[0] });
      else { selectedTile = key; lastRender = ''; render(current); }
      return;
    }
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const action = button.dataset.action;
    if (action === 'open-replay') {
      try {
        const response = await request('replay', { roomId: button.dataset.id });
        replay = response.state;
        startReplay();
      } catch (error) { showToast(error.message); }
      return;
    }
    if (action === 'close-replay') { clearInterval(replayTimer); replayTimer = null; replay = null; lastRender = ''; return render(current); }
    if (action === 'restart-replay') { startReplay(); return; }
    if (action === 'replay-result-image') {
      if (!replay?.result) return;
      const result = replay.result;
      const resultRoom = { id: result.id, winnerTeam: result.winnerTeam, score: result.score || [0, 0], matchFinishedAt: result.endedAt, seats: replay.players.map((player, seat) => ({ ...player, seat, team: player.team ?? seat % 2 })) };
      try {
        const blob = await createResultImage(resultRoom);
        replay.resultImageUrl = URL.createObjectURL(blob);
        render(current);
      } catch (_) { showToast('N?o foi poss?vel gerar a imagem do resultado.'); }
      return;
    }
    if (action === 'download-replay-result' && replay?.resultImageUrl) {
      const link = document.createElement('a');
      link.href = replay.resultImageUrl;
      link.download = 'resultado-domino.png';
      link.click();
      return;
    }
    if (action === 'close-result') { app.querySelector('.result-overlay')?.remove(); return; }
    if (action === 'download-result' || action === 'share-result') {
      try {
        const room = current.room;
        const imageBlob = resultImageRoom === room.id && resultImage ? resultImage : await createResultImage(room);
        const file = new File([imageBlob], 'resultado-domino.png', { type: 'image/png' });
        if (action === 'download-result') { const link = document.createElement('a'); link.href = URL.createObjectURL(imageBlob); link.download = file.name; link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 10000); return; }
        const response = await request('share_replay', { roomId: room.id, round: room.roundNumber || 1 });
        const url = new URL(location.href); url.search = new URLSearchParams({ share: response.state.token, round: String(response.state.round) }).toString();
        const text = `Resultado do Domin?: ${room.score[0]} x ${room.score[1]}. Assista ? reprise: ${url.href}`;
        if (navigator.share && navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], text });
        else { const link = document.createElement('a'); link.href = URL.createObjectURL(imageBlob); link.download = file.name; link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 10000); window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener'); showToast('Imagem baixada. Anexe-a na conversa do WhatsApp.'); }
      } catch (error) { if (error.name !== 'AbortError') showToast(error.message || 'N?o foi poss?vel compartilhar.'); }
      return;
    }
    if (action === 'share-round') { try { const res = await request('share_replay', { roomId: replay.id, round: Number(button.dataset.round) }); const url = new URL(location.href); url.search = new URLSearchParams({ share: res.state.token, round: String(res.state.round) }).toString(); await navigator.clipboard.writeText(url.href); showToast('Link da reprise copiado.'); } catch (error) { showToast(error.message || 'N?o foi poss?vel copiar o link.'); } return; }
    if (action === 'replay-round') { clearInterval(replayTimer); replayTimer = null; replay.roundIndex = Number(button.dataset.roundIndex); replay.eventIndex = 0; replay.done = false; render(current); replayTimer = setInterval(advanceReplay, 1000); return; }
    if (action === 'settings') { settingsOpen = true; return render(current); }
    if (action === 'settings-back') { settingsOpen = false; return render(current); }
    if (action === 'solo' || action === 'create-room') return enterMode(action === 'solo' ? 'solo' : 'create-room');
    if (action === 'show-rooms') { document.querySelector('#public-rooms')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    if (action === 'voice-toggle') return toggleVoiceCall();
    if (action === 'voice-reconnect') return toggleVoiceCall(true);
    if (action === 'home') {
      return perform('home');
    }
    if (action === 'invite') {
      const targetHumans = current?.room?.status === 'waiting' ? current.room.targetHumans : Number(document.querySelector('[data-preserve="humans"]')?.value || 2);
      const targetScore = current?.room?.targetScore || Number(document.querySelector('[data-preserve="lobby-score"]')?.value || 6);
      const response = await perform('invite', { toId: button.dataset.id, targetHumans, targetScore });
      if (response) showToast('Convite enviado.');
      return;
    }
    if (action === 'join-room') {
      if (!current?.player) {
        const input = document.querySelector('[data-field="name"]');
        const name = input?.value?.trim() || '';
        if (!name) {
          showToast('Digite seu nome para entrar.');
          input?.focus();
          return;
        }
        try {
          await request('join', { name });
          const response = await request('join_room', { roomId: button.dataset.id });
          const next = extractState(response);
          if (next) saveState(next, true);
          selectedTile = null;
        } catch (error) {
          showToast(error.message);
          await sync();
        }
        return;
      }
      await perform('join_room', { roomId: button.dataset.id });
      return;
    }
    if (action === 'join-public-room') {
      if (!current?.player) {
        const input = document.querySelector('[data-field="name"]');
        const name = input?.value?.trim() || '';
        if (!name) { showToast('Digite seu nome para entrar.'); input?.focus(); return; }
        try {
          await request('join', { name });
          const response = await request('join_public_room', { roomId: button.dataset.id });
          saveState(extractState(response), true);
          selectedTile = null;
        } catch (error) { showToast(error.message); await sync(); }
        return;
      }
      await perform('join_public_room', { roomId: button.dataset.id });
      return;
    }
    if (action === 'answer') return perform('answer_invite', { inviteId: button.dataset.id, accept: button.dataset.accept === '1' });
    if (action === 'start-room') return perform('start_room');
    if (action === 'bots-minus' || action === 'bots-plus') return perform('room_bots', { count: current.room.botCount + (action === 'bots-plus' ? 1 : -1) });
    if (action === 'team-choice') return perform('room_team', { team: Number(button.dataset.team), ...(button.dataset.botIndex !== undefined ? { botIndex: Number(button.dataset.botIndex) } : button.dataset.memberId ? { memberId: button.dataset.memberId } : {}) });
    if (action === 'play-side') {
      const key = selectedTile || (window.draggedDominoKey || null);
      if (key) return perform('play', { tileKey: key, side: button.dataset.side });
      showToast('Selecione uma pedra ou arraste-a até esta ponta.');
      return;
    }
    if (action === 'pass') {
      button.disabled = true;
      button.classList.add('passing');
      return perform('pass');
    }
    if (action === 'abandon') return perform('abandon');
    if (action === 'leave-room') return perform('leave_room');
    if (action === 'new-solo') {
      try {
        await request('leave_room', {});
        const response = await request('start_solo', { targetScore: 6 });
        saveState(extractState(response), true);
      } catch (error) { showToast(error.message); await sync(); }
    }
  });
  app.addEventListener('change', (event) => {
    const input = event.target.closest('[data-voice-setting]');
    if (!input) return;
    voiceSettings[input.dataset.voiceSetting] = input.checked;
    saveVoiceSettings();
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
    await perform('play', { tileKey: key, side: target.dataset.side });
    window.draggedDominoKey = null;
  });
  soundButton.addEventListener('click', () => {
    soundOn = !soundOn;
    soundButton.textContent = soundOn ? '♫' : '♪';
    soundButton.title = soundOn ? 'Som ligado' : 'Som desligado';
    soundButton.setAttribute('aria-label', soundOn ? 'Desativar sons' : 'Ativar sons');
    if (soundOn) playSound('tile');
  });
  settingsButton.addEventListener('click', () => {
    settingsOpen = !settingsOpen;
    if (current) render(current);
  });
  window.setInterval(updateBotCountdowns, 250);
  window.addEventListener('resize', layoutBoard, { passive: true });
  document.addEventListener('click', () => {
    unlockAudio();
    if (!dominoImpactAudio.dataset.unlocked) {
      const originalVolume = dominoImpactAudio.volume;
      dominoImpactAudio.volume = 0;
      dominoImpactAudio.play().then(() => {
        dominoImpactAudio.pause();
        dominoImpactAudio.currentTime = 0;
        dominoImpactAudio.volume = originalVolume;
        dominoImpactAudio.dataset.unlocked = 'true';
      }).catch(() => { dominoImpactAudio.volume = originalVolume; });
    }
    for (const audio of voiceAudio.values()) {
      if (audio.paused) audio.play().catch(() => { });
    }
  });

  async function start() {
    try {
      const response = await request('bootstrap');
      csrf = response.csrf;
      setConnection(true);
      saveState(response.state || { player: null, screen: 'home' }, true);
      const sharedToken = new URLSearchParams(location.search).get('share');
      const sharedRound = new URLSearchParams(location.search).get('round');
      if (sharedToken && sharedRound) {
        const sharedResponse = await request('shared_replay', { token: sharedToken, round: sharedRound });
        replay = sharedResponse.replay; startReplay();
      }
    } catch (error) {
      setConnection(false);
      showToast(error.message);
      app.innerHTML = renderHome(null);
    }
    window.setInterval(() => { sync(); if (introTimer && Date.now() >= introTimer) { introTimer = null; if (current) render(current); } }, 1300);
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') sync(); });
  start();
})();
