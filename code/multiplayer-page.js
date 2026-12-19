// === Configuration ===
// URL du serveur par défaut
function getDefaultServerUrl() {
  // URL Render déployée
  return 'https://roue-server-6z57.onrender.com';
}

let serverUrl = document.getElementById('serverUrlInput')?.value || getDefaultServerUrl();
let socket = null;
let isHost = false;
let currentSessionCode = null;
let playerName = null;
let lastParticipantCount = 0;
let resultShown = false;
let pendingWinnerId = null;

const playerId = (() => {
  try {
    let id = localStorage.getItem('rouePlayerId');
    if (!id) {
      id = (crypto.randomUUID ? crypto.randomUUID() : 'p' + Date.now() + Math.random().toString(16).slice(2));
      localStorage.setItem('rouePlayerId', id);
    }
    return id;
  } catch (e) { return 'p' + Math.random().toString(16).slice(2); }
})();

function saveSession(code) {
  try { localStorage.setItem('roueSessionCode', code); } catch (e) {}
}
function clearSavedSession() {
  try { localStorage.removeItem('roueSessionCode'); } catch (e) {}
}

function rememberName(name) {
  playerName = name;
  try { localStorage.setItem('rouePlayerName', name); } catch (e) {}
}

// === Éléments DOM ===
const choiceScreen = document.getElementById('choiceScreen');
const hostScreen = document.getElementById('hostScreen');
const participantScreen = document.getElementById('participantScreen');
const connectionStatus = document.getElementById('connectionStatus');

// === Initialisation configuration serveur (override persistant) ===
(() => {
  const input = document.getElementById('serverUrlInput');
  const current = document.getElementById('serverUrlCurrent');
  const saved = localStorage.getItem('serverUrlOverride');

  if (saved) {
    serverUrl = saved;
    if (input) input.value = saved;
  } else {
    // Synchroniser l'UI avec l'auto-détection, pas la valeur codée en dur dans le HTML
    const autodetected = getDefaultServerUrl();
    serverUrl = autodetected;
    if (input) input.value = autodetected;
  }

  if (current) current.textContent = serverUrl;
})();

// === Initialisation Socket.IO ===
function connectToServer() {
  // Préférer la valeur choisie (override) si présente, sinon l'entrée; puis retomber sur la valeur courante
  const inputVal = document.getElementById('serverUrlInput')?.value?.trim();
  const saved = localStorage.getItem('serverUrlOverride');
  serverUrl = saved || inputVal || serverUrl;
  const current = document.getElementById('serverUrlCurrent');
  if (current) current.textContent = serverUrl;
  
  socket = io(serverUrl, {
    transports: ['websocket', 'polling']
  });

  socket.on('connect', () => {
    console.log('✅ Connecté au serveur');
    connectionStatus.innerHTML = '<span class="status-dot" aria-hidden="true"></span><span>Connecté au serveur</span>';
    connectionStatus.className = 'connection-status is-ok';
    // Cacher le lien d'aide si connexion OK
    const helpLink = document.getElementById('helpLink');
    if (helpLink) helpLink.classList.add('hidden');
    // Retrouver sa session après un rafraîchissement ou une coupure
    try {
      const savedCode = localStorage.getItem('roueSessionCode');
      if (savedCode) socket.emit('rejoin_session', { code: savedCode, player_id: playerId });
    } catch (e) {}
  });

  socket.on('disconnect', () => {
    console.log('❌ Déconnecté');
    connectionStatus.innerHTML = '<span class="status-dot" aria-hidden="true"></span><span>Déconnecté du serveur</span>';
    connectionStatus.className = 'connection-status is-error';
  });

  socket.on('connect_error', (err) => {
    console.error('Erreur connexion:', err);
    connectionStatus.innerHTML = '<span class="status-dot" aria-hidden="true"></span><span>Impossible de se connecter au serveur</span>';
    connectionStatus.className = 'connection-status is-error';
    // Afficher le lien d'aide après 2 secondes
    setTimeout(() => {
      const helpLink = document.getElementById('helpLink');
      if (helpLink) helpLink.classList.remove('hidden');
    }, 2000);
  });

  // === Événements serveur ===
  socket.on('session_created', (data) => {
    console.log('Session créée:', data);
    currentSessionCode = data.code;
    isHost = true;
    saveSession(data.code);
    showHostScreen(data.code);
    renderInviteQr();
  });

  socket.on('session_joined', (data) => {
    console.log('Session rejointe:', data);
    currentSessionCode = data.code;
    isHost = !!data.is_host;
    saveSession(data.code);
    if (isHost) {
      showHostScreen(data.code);
      updateParticipantLists(data.participants);
      const objectiveInput = document.getElementById('multiObjective');
      if (objectiveInput) objectiveInput.value = data.objective || '';
      renderInviteQr();
    } else {
      showParticipantScreen(data);
    }
  });

  socket.on('session_restored', (data) => {
    console.log('Session retrouvée:', data);
    currentSessionCode = data.code;
    isHost = !!data.is_host;
    saveSession(data.code);
    if (isHost) {
      showHostScreen(data.code);
      updateParticipantLists(data.participants);
      const objectiveInput = document.getElementById('multiObjective');
      if (objectiveInput) objectiveInput.value = data.objective || '';
      renderInviteQr();
    } else {
      showParticipantScreen(data);
    }
    if (data.last_result && !resultShown) {
      resultShown = true;
      showFinalNameOverlay(data.last_result.winner, data.last_result.is_winner);
    }
  });

  socket.on('session_gone', () => {
    clearSavedSession();
    if (currentSessionCode) {
      currentSessionCode = null;
      isHost = false;
      showChoiceScreen();
    }
  });

  socket.on('host_changed', (data) => {
    console.log('Nouveau host:', data);
    const wasHost = isHost;
    isHost = data.host_pid === playerId;
    updateParticipantLists(data.participants);
    if (isHost && !wasHost && currentSessionCode) {
      showHostScreen(currentSessionCode);
      renderInviteQr();
    } else if (!isHost && wasHost && currentSessionCode) {
      showParticipantScreen({ code: currentSessionCode, objective: document.getElementById('multiObjective')?.value || '', participants: data.participants });
    }
  });

  socket.on('participant_joined', (data) => {
    console.log('Participant rejoint:', data);
    updateParticipantLists(data.participants);
  });

  socket.on('participant_left', (data) => {
    console.log('Participant parti:', data);
    updateParticipantLists(data.participants);
  });

  socket.on('objective_updated', (data) => {
    console.log('Objectif mis à jour:', data.objective);
    if (!isHost) {
      document.getElementById('displayObjective').textContent = data.objective || 'Aucun objectif défini';
    }
  });

  socket.on('wheel_spinning', (data) => {
    console.log('🎡 La roue tourne!', data);
    // Désactiver le bouton de lancement pendant l'animation
    const launchBtn = document.getElementById('launchWheelBtn');
    if (launchBtn) launchBtn.disabled = true;
    pendingWinnerId = data.winner_id || null;
    showWheel(data.participants, data.objective, data.winner_index, data.countdown_ms || 0);
  });

  socket.on('wheel_result', (data) => {
    if (resultShown) return;
    resultShown = true;
    console.log('🎯 Résultat:', data);
    // Afficher immédiatement le nom après réception du résultat
    showFinalNameOverlay(data.winner, data.is_winner);
    // Réactiver le bouton de lancement côté host
    const launchBtn = document.getElementById('launchWheelBtn');
    if (launchBtn) launchBtn.disabled = lastParticipantCount < 2;
  });

  socket.on('error', (data) => {
    alert('❌ ' + data.message);
  });
}

// === Enregistrement de l'URL serveur ===
document.getElementById('saveServerUrlBtn')?.addEventListener('click', () => {
  const input = document.getElementById('serverUrlInput');
  const current = document.getElementById('serverUrlCurrent');
  const val = (input?.value || '').trim();

  if (!val) {
    localStorage.removeItem('serverUrlOverride');
    serverUrl = getDefaultServerUrl();
    if (input) input.value = serverUrl;
  } else {
    try {
      // Valide minimalement l'URL
      new URL(val);
    } catch (e) {
      alert('URL invalide. Exemple: https://192.168.1.7:5000');
      return;
    }
    localStorage.setItem('serverUrlOverride', val);
    serverUrl = val;
  }

  if (current) current.textContent = serverUrl;

  // Reconnexion avec la nouvelle URL
  try { socket?.disconnect(); } catch (e) {}
  connectToServer();
});

// === Test de connexion (ping /health) ===
document.getElementById('testServerUrlBtn')?.addEventListener('click', async () => {
  const input = document.getElementById('serverUrlInput');
  const statusEl = document.getElementById('testServerStatus');
  const raw = (input?.value || serverUrl).trim();
  if (!raw) return;
  const base = raw.replace(/\/$/, '');
  const url = base + '/health';
  if (statusEl) {
    statusEl.textContent = 'Test…';
    statusEl.className = 'ml-2 text-xs text-gray-500';
  }
  try {
    const res = await fetch(url, { mode: 'cors', cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    await res.json().catch(() => ({}));
    if (statusEl) {
      statusEl.textContent = '✅ OK';
      statusEl.className = 'ml-2 text-xs font-semibold text-green-600 dark:text-green-400';
    }
  } catch (e) {
    if (statusEl) {
      statusEl.textContent = '❌ Échec';
      statusEl.className = 'ml-2 text-xs font-semibold text-red-600 dark:text-red-400';
    }
  }
});


// === Navigation par onglets (menu bas) ===
function switchTab(name) {
  document.querySelectorAll('.app-page').forEach((page) => {
    page.classList.toggle('hidden', page.id !== 'page-' + name);
  });
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    const active = btn.dataset.tab === name;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  window.scrollTo({ top: 0 });
}
document.querySelectorAll('.tab-btn[data-tab]').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});
// Onglet demandé dans l'URL (liens depuis la page solo)
const requestedTab = new URLSearchParams(window.location.search).get('tab');
if (['home', 'sessions', 'settings'].includes(requestedTab)) switchTab(requestedTab);

// === Affichage des écrans ===
function showChoiceScreen() {
  choiceScreen.classList.remove('hidden');
  hostScreen.classList.add('hidden');
  participantScreen.classList.add('hidden');
  document.getElementById('wheelContainer').classList.add('hidden');
  currentSessionCode = null;
  isHost = false;
}

function showHostScreen(code) {
  switchTab('home');
  choiceScreen.classList.add('hidden');
  hostScreen.classList.remove('hidden');
  participantScreen.classList.add('hidden');
  document.getElementById('sessionCode').textContent = code;
}

function showParticipantScreen(data) {
  switchTab('home');
  choiceScreen.classList.add('hidden');
  hostScreen.classList.add('hidden');
  participantScreen.classList.remove('hidden');
  document.getElementById('joinedSessionCode').textContent = data.code;
  document.getElementById('displayObjective').textContent = data.objective || 'En attente de l\'objectif...';
  updateParticipantLists(data.participants);
}

// === Gestion des participants ===
function updateParticipantLists(participants) {
  lastParticipantCount = participants.length;
  const list1 = document.getElementById('participantList');
  const list2 = document.getElementById('participantList2');
  const count1 = document.getElementById('participantCount');
  const count2 = document.getElementById('participantCount2');
  const noParticipants = document.getElementById('noParticipants');
  const launchBtn = document.getElementById('launchWheelBtn');

  const avatarColors = ['#ec4899', '#3b82f6', '#10b981', '#f59e0b', '#8b5cf6', '#06b6d4', '#f43f5e', '#84cc16'];
  const html = participants.map((p, i) => `
    <div class="participant-chip${p.connected === false ? ' is-away' : ''}">
      <span class="participant-avatar" style="background:${avatarColors[i % avatarColors.length]}">${escapeHtml((p.name || '?').trim().charAt(0).toUpperCase() || '?')}</span>
      <span class="min-w-0">
        <span class="participant-name">${escapeHtml(p.name)}</span>
        <span class="participant-role">${p.connected === false ? 'Déconnecté…' : (p.is_host ? 'HOST' : 'Joueur')}</span>
      </span>
    </div>
  `).join('');

  if (list1) list1.innerHTML = html;
  if (list2) list2.innerHTML = html;
  if (count1) count1.textContent = participants.length;
  if (count2) count2.textContent = participants.length;
  
  if (noParticipants) {
    noParticipants.style.display = participants.length > 0 ? 'none' : 'block';
  }
  
  if (launchBtn) {
    launchBtn.disabled = participants.length < 2;
  }
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

// === Création de session ===
document.getElementById('createSessionBtn')?.addEventListener('click', () => {
  const name = document.getElementById('hostNameInput').value.trim();
  if (!name) {
    alert('Entre ton prénom !');
    return;
  }
  rememberName(name);
  socket.emit('create_session', { host_name: name, player_id: playerId });
});

// === Rejoindre session ===
document.getElementById('joinSessionBtn')?.addEventListener('click', () => {
  const name = document.getElementById('playerNameInput').value.trim();
  const code = document.getElementById('joinCodeInput').value.trim();
  
  if (!name) {
    alert('Entre ton prénom !');
    return;
  }
  if (!code || code.length !== 4) {
    alert('Entre un code à 4 chiffres !');
    return;
  }
  
  rememberName(name);
  socket.emit('join_session', { code: code, participant_name: name, player_id: playerId });
});

// === Mise à jour objectif ===
document.getElementById('multiObjective')?.addEventListener('input', (e) => {
  if (isHost && currentSessionCode) {
    socket.emit('update_objective', { 
      code: currentSessionCode, 
      objective: e.target.value 
    });
  }
});

// === Lancement de la roue ===
document.getElementById('launchWheelBtn')?.addEventListener('click', () => {
  if (!isHost || !currentSessionCode) return;
  
  const objective = document.getElementById('multiObjective').value.trim();
  socket.emit('spin_wheel', { code: currentSessionCode, objective: objective });
});

// === Quitter session ===
function leaveSession() {
  clearSavedSession();
  if (currentSessionCode) {
    socket.emit('leave_session', { code: currentSessionCode });
  }
  showChoiceScreen();
}

document.getElementById('leaveSessionBtn')?.addEventListener('click', leaveSession);
document.getElementById('leaveSessionBtn2')?.addEventListener('click', leaveSession);


// === Sons de la roue ===
let audioCtx = null;
function ensureAudio() {
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
  } catch (e) {}
}
document.addEventListener('pointerdown', ensureAudio, { passive: true });

function playTick() {
  if (!audioCtx || audioCtx.state !== 'running') return;
  try {
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'square';
    osc.frequency.value = 1400;
    gain.gain.setValueAtTime(0.045, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.035);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + 0.04);
  } catch (e) {}
}

function playCountdownBeep(final) {
  if (!audioCtx || audioCtx.state !== 'running') return;
  try {
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.value = final ? 880 : 440;
    gain.gain.setValueAtTime(0.08, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + (final ? 0.35 : 0.18));
    osc.connect(gain).connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + (final ? 0.4 : 0.22));
  } catch (e) {}
}

// === Affichage de la roue ===
function showWheel(participants, objective, winnerIndex, countdownMs) {
  resultShown = false;
  const wheelContainer = document.getElementById('wheelContainer');
  wheelContainer.classList.remove('hidden');

  // Récupérer les noms
  const names = participants.map(p => p.name);

  // Reconstruire l'overlay à chaque lancer : canvas neuf, objectif affiché.
  wheelContainer.innerHTML = `
    <button id="backFromWheelBtn" class="wheel-back">⬅️ Retour</button>
    <div class="wheel-stage">
      ${objective ? `<p class="wheel-objective">Objectif : ${escapeHtml(objective)}</p>` : ''}
      <div class="wheel-frame">
        <canvas id="wheelCanvas"></canvas>
        <div class="wheel-pointer" aria-hidden="true"></div>
      </div>
      <p class="wheel-status" id="wheelStatus">La roue tourne…</p>
    </div>
  `;

  document.getElementById('backFromWheelBtn')?.addEventListener('click', () => {
    resetAfterSpin();
  });

  // Compte à rebours synchronisé, puis animation
  const delay = Math.max(0, countdownMs || 0);
  if (delay > 0) {
    const status = document.getElementById('wheelStatus');
    const frame = wheelContainer.querySelector('.wheel-frame');
    frame?.classList.add('is-countdown');
    const badge = document.createElement('div');
    badge.className = 'countdown-badge';
    frame?.append(badge);
    let remaining = Math.ceil(delay / 1000);
    const showCount = () => {
      badge.textContent = remaining;
      badge.classList.remove('pop');
      void badge.offsetWidth;
      badge.classList.add('pop');
      if (status) status.textContent = 'Prêts ?';
      playCountdownBeep(false);
      if (navigator.vibrate) navigator.vibrate(30);
    };
    showCount();
    const timer = setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        clearInterval(timer);
        badge.remove();
        frame?.classList.remove('is-countdown');
        if (status) status.textContent = 'La roue tourne…';
        playCountdownBeep(true);
        if (navigator.vibrate) navigator.vibrate(80);
      } else {
        showCount();
      }
    }, 1000);
  }
  setTimeout(() => {
    spinWheel(names, winnerIndex);
  }, 500 + delay);
}

// === Animation de la roue ===
function spinWheel(names, winnerIndex) {
  const canvas = document.getElementById('wheelCanvas');
  if (!canvas) return;
  
  const ctx = canvas.getContext('2d');
  const size = 500;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = size * dpr;
  canvas.height = size * dpr;
  
  let angle = 0;
  const duration = 4.5; // secondes
  const minSpins = 5;
  
  // Destination tirée par le serveur, identique sur tous les écrans.
  const n = names.length;
  const targetIndex = Number.isInteger(winnerIndex) && winnerIndex >= 0 && winnerIndex < n
    ? winnerIndex
    : Math.floor(Math.random() * n);
  const winnerName = names[targetIndex] || '';
  const slice = (Math.PI * 2) / n;
  const targetCenter = targetIndex * slice + slice / 2;
  let finalAngle = (-Math.PI / 2) - targetCenter;
  const extra = minSpins * (Math.PI * 2);
  const startAngle = 0;
  const delta = extra + ((finalAngle - startAngle) % (Math.PI * 2));
  const totalAngle = startAngle + delta;
  
  const start = performance.now();
  
  function easeOutCubic(t) { return 1 - Math.pow(1 - t, 3); }
  
  function draw(currentAngle) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);
    
    const cx = size / 2;
    const cy = size / 2;
    const radius = size * 0.42;
    
    // Fond papier
    ctx.fillStyle = '#f6f1e7';
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();
    
    // Segments
    const palette = ['#ff4d2e','#ffc800','#2438ff','#0a7a4b','#ff8a00','#9fd8ff','#f6f1e7','#16130e'];
    
    for (let i = 0; i < n; i++) {
      const start = currentAngle + i * slice;
      const end = start + slice;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, radius, start, end);
      ctx.closePath();
      ctx.fillStyle = palette[i % palette.length];
      ctx.fill();
      ctx.strokeStyle = '#16130e';
      ctx.lineWidth = 3;
      ctx.stroke();
      
      // Texte
      const label = names[i] || '—';
      ctx.save();
      ctx.translate(cx, cy);
      const mid = start + slice / 2;
      ctx.rotate(mid);
      ctx.textAlign = 'right';
      const darkSegment = ['#2438ff', '#0a7a4b', '#16130e'].includes(palette[i % palette.length]);
      ctx.fillStyle = darkSegment ? '#f6f1e7' : '#16130e';
      ctx.font = '800 16px system-ui, sans-serif';
      ctx.fillText(label.toUpperCase(), radius - 14, 6);
      ctx.restore();
    }
    
    // Anneau extérieur
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.strokeStyle = '#16130e';
    ctx.lineWidth = 6;
    ctx.stroke();

    // Cercle central
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 0.16, 0, Math.PI * 2);
    ctx.fillStyle = '#f6f1e7';
    ctx.fill();
    ctx.strokeStyle = '#16130e';
    ctx.lineWidth = 4;
    ctx.stroke();
  }
  
  let lastSegment = -1;
  function tick(now) {
    const p = Math.min(1, (now - start) / (duration * 1000));
    const eased = easeOutCubic(p);
    angle = startAngle + delta * eased;
    draw(angle);
    const segment = Math.floor((((-Math.PI / 2) - angle) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) / slice);
    if (segment !== lastSegment) {
      if (lastSegment !== -1) playTick();
      lastSegment = segment;
    }
    
    if (p < 1) {
      requestAnimationFrame(tick);
    } else {
      // Animation terminée
      console.log('Animation terminée');
      if (navigator.vibrate) navigator.vibrate(90);
      // Le host envoie ensuite le résultat pour tout le monde
      if (isHost && currentSessionCode) {
        setTimeout(() => {
          try {
            socket.emit('wheel_result', { code: currentSessionCode, winner: winnerName });
          } catch (e) { console.error(e); }
        }, 800);
      }
      // Filet de sécurité : si le résultat du serveur n'arrive pas,
      // on affiche quand même le gagnant connu localement.
      setTimeout(() => {
        if (resultShown) return;
        resultShown = true;
        showFinalNameOverlay(winnerName, pendingWinnerId === playerId);
        const launchBtn = document.getElementById('launchWheelBtn');
        if (launchBtn) launchBtn.disabled = lastParticipantCount < 2;
      }, 2200);
    }
  }
  
  requestAnimationFrame(tick);
}

// === Confettis ===
function launchConfetti() {
  const canvas = document.createElement('canvas');
  canvas.className = 'confetti-canvas';
  document.body.append(canvas);
  const ctx = canvas.getContext('2d');
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  const colors = ['#f472b6', '#60a5fa', '#34d399', '#f59e0b', '#a78bfa', '#fde68a'];
  const pieces = Array.from({ length: 140 }, () => ({
    x: Math.random() * canvas.width,
    y: -20 - Math.random() * canvas.height * 0.4,
    w: 6 + Math.random() * 7,
    h: 8 + Math.random() * 9,
    vy: 2.2 + Math.random() * 3.2,
    vx: -1.4 + Math.random() * 2.8,
    angle: Math.random() * Math.PI,
    spin: -0.12 + Math.random() * 0.24,
    color: colors[Math.floor(Math.random() * colors.length)]
  }));
  const start = performance.now();
  function frame(now) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const piece of pieces) {
      piece.x += piece.vx;
      piece.y += piece.vy;
      piece.angle += piece.spin;
      ctx.save();
      ctx.translate(piece.x, piece.y);
      ctx.rotate(piece.angle);
      ctx.fillStyle = piece.color;
      ctx.fillRect(-piece.w / 2, -piece.h / 2, piece.w, piece.h);
      ctx.restore();
    }
    if (now - start < 2800) {
      requestAnimationFrame(frame);
    } else {
      canvas.remove();
    }
  }
  requestAnimationFrame(frame);
}

// === Affichage final du nom (la roue disparaît) ===
function showFinalNameOverlay(winnerName, isWinner) {
  const wheelContainer = document.getElementById('wheelContainer');
  if (!wheelContainer) return;
  wheelContainer.classList.remove('hidden');
  wheelContainer.innerHTML = `
    <div class="result-card">
      <div class="result-emoji">${isWinner ? 'AÏE.' : '★'}</div>
      <h2 class="result-title">${isWinner ? "C'est toi !" : 'Le perdant est'}</h2>
      <p class="result-name">${escapeHtml(winnerName)}</p>
      <button id="replayBtnFinal" class="btn btn-white">Rejouer</button>
    </div>
  `;

  launchConfetti();
  if (isWinner && navigator.vibrate) navigator.vibrate([120, 60, 200]);

  document.getElementById('replayBtnFinal')?.addEventListener('click', () => {
    resetAfterSpin();
  });
}

// === Écran perdant ===
function showWinnerScreen(winnerName) {
  // ID Google Drive fourni par l'utilisateur
  const DRIVE_ID = '19NBtyvqr0yCtXFUS6oQCRlDu9eWX_Cfb';
  // Essaye l'autoplay muet pour augmenter les chances d'autoplay sur mobile
  const EMBED_URL = `https://drive.google.com/file/d/${DRIVE_ID}/preview?autoplay=1&mute=1`;

  document.getElementById('wheelContainer').innerHTML = `
    <div class="text-center winner-screen">
      <div class="winner-media">
        <iframe
          class="winner-iframe"
          src="${EMBED_URL}"
          width="640"
          height="480"
          allow="autoplay; encrypted-media"
          allowfullscreen
          loading="eager"
          referrerpolicy="no-referrer"
        ></iframe>
      </div>
      <div class="winner-content">
        <h2 class="text-7xl font-black text-white mb-4 animate-bounce">TU AS ÉTÉ CHOISI !</h2>
        <p class="text-4xl text-white/90 mb-8 font-bold">${escapeHtml(winnerName)}</p>
        <div class="text-9xl mb-6 animate-pulse">🎉</div>
        <div class="flex items-center justify-center gap-3">
          <button id="replayBtnWin" class="px-8 py-4 bg-white text-purple-600 rounded-xl font-bold text-xl hover:scale-105 transition-transform shadow-2xl">
            Rejouer
          </button>
        </div>
      </div>
    </div>
  `;

  document.getElementById('replayBtnWin')?.addEventListener('click', () => {
    resetAfterSpin();
  });
}

// === Écran résultat (pour les perdants) ===
function showResultScreen(winnerName) {
  const DRIVE_ID = '19NBtyvqr0yCtXFUS6oQCRlDu9eWX_Cfb';
  const EMBED_URL = `https://drive.google.com/file/d/${DRIVE_ID}/preview?autoplay=1&mute=1`;
  document.getElementById('wheelContainer').innerHTML = `
    <div class="text-center winner-screen">
      <div class="winner-media">
        <iframe
          class="winner-iframe"
          src="${EMBED_URL}"
          width="640"
          height="480"
          allow="autoplay; encrypted-media"
          allowfullscreen
          loading="eager"
          referrerpolicy="no-referrer"
        ></iframe>
      </div>
      <div class="winner-content">
        <h2 class="text-5xl font-bold text-white mb-4">Le perdant est</h2>
        <p class="text-6xl font-black text-yellow-300 mb-8">${escapeHtml(winnerName)}</p>
        <div class="flex items-center justify-center gap-3">
          <button id="replayBtnLose" class="px-8 py-4 bg-white text-purple-600 rounded-xl font-bold text-xl hover:scale-105 transition-transform">
            Rejouer
          </button>
        </div>
      </div>
    </div>
  `;

  document.getElementById('replayBtnLose')?.addEventListener('click', () => {
    resetAfterSpin();
  });
}

// === Réinitialiser l'affichage après un lancer ===
function resetAfterSpin() {
  const wheelContainer = document.getElementById('wheelContainer');
  // Cacher l'overlay
  wheelContainer.classList.add('hidden');
  // Réactiver le bouton de lancement côté host pour rejouer
  const launchBtn = document.getElementById('launchWheelBtn');
  if (launchBtn) launchBtn.disabled = lastParticipantCount < 2;
  // Pas de rechargement de page: on garde la session et les participants
}


// === QR code d'invitation ===
function renderInviteQr() {
  const box = document.getElementById('inviteQr');
  if (!box || !currentSessionCode) return;
  box.innerHTML = '';
  if (typeof QRCode === 'undefined') {
    box.closest('.qr-wrap')?.classList.add('hidden');
    return;
  }
  box.closest('.qr-wrap')?.classList.remove('hidden');
  new QRCode(box, {
    text: inviteUrl(),
    width: 148,
    height: 148,
    colorDark: '#16130e',
    colorLight: '#ffffff',
    correctLevel: QRCode.CorrectLevel.M
  });
}

// === Lien d'invitation, prénom mémorisé, touche Entrée ===
function inviteUrl() {
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = '';
  if (currentSessionCode) url.searchParams.set('code', currentSessionCode);
  return url.toString();
}

async function copyInviteLink() {
  const feedback = document.getElementById('inviteFeedback');
  try {
    await navigator.clipboard.writeText(inviteUrl());
    if (feedback) feedback.textContent = 'Lien copié. Envoie-le.';
  } catch (e) {
    if (feedback) feedback.textContent = inviteUrl();
  }
}

document.getElementById('copyInviteBtn')?.addEventListener('click', copyInviteLink);
document.getElementById('shareInviteBtn')?.addEventListener('click', async () => {
  if (navigator.share) {
    try {
      await navigator.share({ title: 'Roue des prénoms', text: `Rejoins ma session, code ${currentSessionCode}`, url: inviteUrl() });
    } catch (e) { /* partage annulé */ }
  } else {
    copyInviteLink();
  }
});

(() => {
  const savedName = (() => { try { return localStorage.getItem('rouePlayerName'); } catch (e) { return null; } })();
  if (savedName) {
    const hostInput = document.getElementById('hostNameInput');
    const playerInput = document.getElementById('playerNameInput');
    if (hostInput && !hostInput.value) hostInput.value = savedName;
    if (playerInput && !playerInput.value) playerInput.value = savedName;
  }
  const codeParam = new URLSearchParams(window.location.search).get('code');
  if (codeParam && /^\d{4}$/.test(codeParam)) {
    const codeInput = document.getElementById('joinCodeInput');
    if (codeInput) codeInput.value = codeParam;
    const nameInput = document.getElementById('playerNameInput');
    if (nameInput && !nameInput.value) nameInput.focus();
  }
})();

document.getElementById('hostNameInput')?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') document.getElementById('createSessionBtn')?.click();
});
document.getElementById('playerNameInput')?.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  const code = document.getElementById('joinCodeInput')?.value.trim();
  if (code) document.getElementById('joinSessionBtn')?.click();
  else document.getElementById('joinCodeInput')?.focus();
});
document.getElementById('joinCodeInput')?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') document.getElementById('joinSessionBtn')?.click();
});

// === Theme Toggle ===
const themeToggle = document.getElementById('themeToggle');
const html = document.documentElement;

function updateThemeIcon() {
  const isDark = html.classList.contains('dark');
  themeToggle.querySelector('span').textContent = isDark ? '☀️' : '🌙';
}

themeToggle?.addEventListener('click', () => {
  html.classList.toggle('dark');
  localStorage.setItem('theme', html.classList.contains('dark') ? 'dark' : 'light');
  updateThemeIcon();
});

// Charger le thème
if (localStorage.getItem('theme') === 'dark' || 
    (!localStorage.getItem('theme') && window.matchMedia('(prefers-color-scheme: dark)').matches)) {
  html.classList.add('dark');
}
updateThemeIcon();

// === Connexion au chargement ===
connectToServer();

// === Découverte: sessions actives ===
function requestActiveSessions() {
  try { socket?.emit('get_active_sessions'); } catch (e) {}
}

// placeholder removed; rendering is handled inline in the event listener below

socket?.on?.('active_sessions', (payload) => {
  const sessions = payload?.sessions || [];
  const listEl = document.getElementById('activeSessionsList');
  const emptyEl = document.getElementById('noActiveSessions');
  if (!listEl || !emptyEl) return;

  if (!sessions.length) {
    listEl.innerHTML = '';
    emptyEl.style.display = 'block';
    return;
  }
  emptyEl.style.display = 'none';
  listEl.innerHTML = sessions.map(s => {
    const count = s.participants_count || 0;
    const spinning = s.spinning ? '<span class="session-live"> · en cours</span>' : '';
    const objective = s.objective ? `<div class="session-card-meta">Objectif : ${escapeHtml(s.objective)}</div>` : '';
    return `
      <div class="session-card">
        <div class="min-w-0">
          <div class="session-card-host">${escapeHtml(s.host_name || 'Host')}${spinning}</div>
          ${objective}
          <div class="session-card-meta">${count} joueur(s)</div>
        </div>
        <button data-code="${s.code}" class="joinWithoutCodeBtn btn btn-blue btn-small">Rejoindre</button>
      </div>
    `;
  }).join('');

  // Attacher les actions rejoindre
  listEl.querySelectorAll('.joinWithoutCodeBtn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const code = e.currentTarget.getAttribute('data-code');
      // tenter d'utiliser un nom existant, sinon demander
      let name = playerName || document.getElementById('playerNameInput')?.value?.trim();
      if (!name) {
        name = prompt('Entre ton prénom pour rejoindre:') || '';
        name = name.trim();
      }
      if (!name) return;
      rememberName(name);
      socket.emit('join_session', { code, participant_name: name, player_id: playerId });
    });
  });
});

document.getElementById('refreshSessionsBtn')?.addEventListener('click', requestActiveSessions);

// Demander la liste au chargement (petit délai après connexion)
setTimeout(requestActiveSessions, 800);
