'use strict';
/* global SchafkopfEngine, SCHAFKOPF_FIREBASE_CONFIG */
const E = SchafkopfEngine;
const $ = id => document.getElementById(id);
const show = id => $(id).classList.remove('hidden');
const hide = id => $(id).classList.add('hidden');
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const FB_VERSION = '10.14.1';

let db = null, fb = null, roomRef = null;
let myPid = null, myName = '';
let roomCode = null, isHost = false, joined = false;
let cur = null;
let localMode = false, soloMode = false;
let waiting = false, actionTimer = null, botTimer = null, pendingRevision = null;
let actionQueue = [], draining = false;
const queuedActions = new Set();
let endShownFor = '';
let bidChoiceOpen = false, bidChoiceKey = '';
let playEpoch = 0, nextRoundBusy = false, botStrikes = 0, botStrikeKey = '';

function toast(msg, ms = 2600) {
  const t = $('toast');
  t.textContent = msg;
  show('toast');
  clearTimeout(t._h);
  t._h = setTimeout(() => hide('toast'), ms);
}
function showScreen(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.add('hidden'));
  show(id);
}
function err(msg) { $('start-error').textContent = msg; }
function playerName(pid) { return cur?.players?.[pid]?.name || '?'; }
const ASSET_VERSION = '28';
function cardFile(card) { return `assets/cards/${E.cardId(card)}.jpg?v=${ASSET_VERSION}`; }
function modelFile(card) { return `assets/models/${E.cardId(card)}.glb?v=${ASSET_VERSION}`; }

// ---------- Firebase ----------
async function ensureFb() {
  if (db) return true;
  if (!window.SCHAFKOPF_FIREBASE_CONFIG) return false;
  const base = `https://www.gstatic.com/firebasejs/${FB_VERSION}/`;
  const appMod = await import(base + 'firebase-app.js');
  fb = await import(base + 'firebase-database.js');
  db = fb.getDatabase(appMod.initializeApp(window.SCHAFKOPF_FIREBASE_CONFIG));
  return true;
}
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function newCode() {
  let s = '';
  for (let i = 0; i < 4; i++) s += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  return s;
}
async function createRoom() {
  if (!(await ensureFb())) return err('Firebase ist nicht konfiguriert');
  myPid = 'p' + Math.random().toString(36).slice(2, 10);
  for (let i = 0; i < 10; i++) {
    const code = newCode();
    const ref = fb.ref(db, 'rooms/schafkopf-v1/' + code);
    if (!(await fb.get(ref)).exists()) {
      roomCode = code;
      roomRef = ref;
      sessionStorage.setItem('sk-pid-' + code, myPid);
      await fb.set(ref, {
        code, status: 'lobby', hostId: myPid, createdAt: Date.now(),
        players: { [myPid]: { name: myName, connected: true, joinedAt: Date.now() } },
      });
      afterJoin();
      return;
    }
  }
  err('Kein freier Raum — nochmal versuchen');
}
async function joinRoom(code) {
  if (!(await ensureFb())) return err('Firebase ist nicht konfiguriert');
  code = (code || '').toUpperCase().trim();
  if (code.length !== 4) return err('Code hat 4 Zeichen');
  const ref = fb.ref(db, 'rooms/schafkopf-v1/' + code);
  const snap = await fb.get(ref);
  if (!snap.exists()) return err('Raum nicht gefunden');
  const room = snap.val();
  myPid = sessionStorage.getItem('sk-pid-' + code) || 'p' + Math.random().toString(36).slice(2, 10);
  const humans = Object.entries(room.players || {}).filter(([, p]) => !p.bot);
  const existing = room.players && room.players[myPid];
  if (room.status !== 'lobby' && !existing) return err('Das Spiel läuft schon');
  if (!existing && humans.length >= 4) return err('Raum ist voll (max. 4)');
  roomCode = code;
  roomRef = ref;
  sessionStorage.setItem('sk-pid-' + code, myPid);
  await fb.update(fb.child(roomRef, 'players/' + myPid), {
    name: myName, connected: true,
    joinedAt: (existing && existing.joinedAt) || Date.now(),
  });
  afterJoin();
}
function afterJoin() {
  joined = true;
  localMode = false;
  soloMode = false;
  fb.onDisconnect(fb.child(roomRef, 'players/' + myPid + '/connected')).set(false);
  subscribeRoom();
  showScreen('screen-lobby');
  renderLobby();
}
function subscribeRoom() {
  fb.onValue(roomRef, snap => {
    cur = snap.val();
    if (cur) E.normalizeState(cur);
    if (!cur) { toast('Der Raum wurde geschlossen'); leaveRoom(true); return; }
    const becameHost = !isHost && cur.hostId === myPid;
    isHost = cur.hostId === myPid;
    const host = cur.players && cur.players[cur.hostId];
    if (joined && host && host.connected === false) {
      fb.runTransaction(fb.child(roomRef, 'hostId'), h => {
        const hNow = cur.players && cur.players[h];
        return (hNow && hNow.connected === false) ? myPid : undefined;
      });
    }
    if (waiting && pendingRevision && E.revision(cur) !== pendingRevision) unlockAction();
    if (cur.status === 'lobby') { showScreen('screen-lobby'); renderLobby(); }
    else { showScreen('screen-game'); renderGame(); }
    if (becameHost) Object.entries(cur.actions || {}).forEach(([key, action]) => queueAction(key, action));
    scheduleBots();
  });
  fb.onChildAdded(fb.child(roomRef, 'actions'), snap => {
    if (isHost) queueAction(snap.key, snap.val());
  });
  fb.onChildAdded(fb.child(roomRef, 'feedback/' + myPid), snap => {
    unlockAction();
    renderGame();
    toast(snap.val());
    fb.remove(snap.ref);
  });
}
function queueAction(key, action) {
  if (queuedActions.has(key)) return;
  queuedActions.add(key);
  actionQueue.push({ key, action, ref: roomRef, host: myPid });
  drainActions();
}
async function drainActions() {
  if (draining) return;
  draining = true;
  try {
    while (actionQueue.length) {
      const { key, action, ref, host } = actionQueue.shift();
      let error;
      try {
        if (ref !== roomRef || !isHost) continue;
        const result = await fb.runTransaction(ref, state => {
          error = null;
          if (state?.hostId !== host || !state.actions?.[key]) return;
          if (action.revision == null) { error = 'Bitte lade das Spiel neu'; return; }
          const applied = E.applyAction(state, action.pid, action);
          if (!applied.ok) { error = applied.err; return; }
          delete state.actions[key];
          return state;
        }, { applyLocally: false });
        if (!result.committed && error) {
          await fb.push(fb.child(ref, 'feedback/' + action.pid), error);
          await fb.remove(fb.child(ref, 'actions/' + key));
        }
      } catch (e) {
        console.warn('Aktion konnte nicht angewendet werden', e);
        // Nicht quittierte Aktionen bleiben beim Raum.
      } finally { queuedActions.delete(key); }
    }
  } finally { draining = false; }
}
function sendAction(a) {
  if (!myTurn() || waiting || !cur || !['bidding', 'playing'].includes(cur.status)) return;
  const revision = E.revision(cur);
  a = { ...a, revision };
  pendingRevision = revision;
  if (localMode) {
    applyLocal(a, E.currentTurnPid(cur));
    return;
  }
  waiting = true;
  renderGame();
  actionTimer = setTimeout(() => {
    unlockAction();
    renderGame();
    toast('Der Raum antwortet nicht. Prüfe deine Verbindung.');
  }, 8000);
  fb.push(fb.child(roomRef, 'actions'), Object.assign({ pid: myPid }, a)).catch(() => {
    if (!waiting) return;
    unlockAction();
    renderGame();
    toast('Zug konnte nicht gesendet werden.');
  });
}
function unlockAction() {
  clearTimeout(actionTimer);
  waiting = false;
  pendingRevision = null;
}
function applyLocal(action, pid) {
  const r = E.applyAction(cur, pid, action);
  if (!r.ok) return toast(r.err);
  renderGame();
  scheduleBots();
}

// ---------- Lobby ----------
function renderLobby() {
  $('lobby-code').textContent = roomCode;
  const ul = $('lobby-players');
  const players = cur && cur.players ? cur.players : {};
  const ids = Object.keys(players).filter(pid => !players[pid].bot)
    .sort((x, y) => (players[x].joinedAt || 0) - (players[y].joinedAt || 0));
  ul.innerHTML = ids.map(pid => {
    const p = players[pid];
    const me = pid === myPid ? ' (du)' : '';
    const crown = pid === cur.hostId ? ' <span class="crown">👑</span>' : '';
    return `<li><span class="dot${p.connected === false ? ' off' : ''}"></span>${esc(p.name)}${me}${crown}</li>`;
  }).join('');
  if (isHost) {
    show('btn-start-game');
    $('btn-start-game').disabled = !ids.length;
    $('lobby-wait').textContent = ids.length < 4 ? `Noch ${4 - ids.length} Platz${ids.length === 3 ? '' : 'e'} — leere Plätze füllen Bots.` : 'Vier Spieler bereit.';
  } else {
    hide('btn-start-game');
    $('lobby-wait').textContent = 'Warte auf den Host …';
  }
}
async function hostStartGame() {
  const ids = Object.keys(cur.players)
    .filter(pid => !cur.players[pid].bot && cur.players[pid].connected !== false)
    .sort((x, y) => (cur.players[x].joinedAt || 0) - (cur.players[y].joinedAt || 0));
  while (ids.length < 4) {
    const botCount = Object.keys(cur.players).filter(pid => cur.players[pid].bot).length;
    const bot = 'bot' + (botCount + 1);
    cur.players[bot] = { name: ['Sepp', 'Vroni', 'Xaver'][botCount] || 'Bot ' + (botCount + 1), bot: true, connected: true, joinedAt: Date.now() + botCount };
    ids.push(bot);
  }
  cur.order = ids.slice(0, 4);
  cur.actions = null;
  E.deal(cur);
  await fb.set(roomRef, cur);
}

// ---------- Bots ----------
function stopSchedulers() {
  playEpoch++;
  clearTimeout(botTimer);
  botTimer = null;
  clearTimeout(actionTimer);
  actionTimer = null;
  waiting = false;
  pendingRevision = null;
  bidChoiceOpen = false;
  bidChoiceKey = '';
  botStrikes = 0;
  botStrikeKey = '';
  actionQueue.length = 0;
  queuedActions.clear();
}
function dismissEnd() {
  endShownFor = '';
  hide('modal-end');
}
function scheduleBots() {
  clearTimeout(botTimer);
  botTimer = null;
  if (!cur || !['bidding', 'playing'].includes(cur.status)) return;
  if (!localMode && !isHost) return;
  const pid = E.currentTurnPid(cur);
  if (!pid || !cur.players?.[pid]?.bot) return;
  const trickPause = cur.status === 'playing' && cur.trick && !cur.trick.plays.length && cur.lastTrick && cur.move?.t === 'trick';
  const delay = trickPause ? 2300 + Math.random() * 500 : (cur.status === 'bidding' ? 1250 + Math.random() * 650 : 680 + Math.random() * 520);
  const epoch = playEpoch;
  const round = cur.round || 0;
  const revision = E.revision(cur);
  botTimer = setTimeout(() => applyBotMove(pid, epoch, round, revision), delay);
}
function botMayRetry(key) {
  if (botStrikeKey !== key) { botStrikeKey = key; botStrikes = 0; }
  botStrikes++;
  return botStrikes <= 4;
}
async function applyBotMove(expectedPid, epoch, round, revision) {
  if (epoch !== playEpoch || !cur || !['bidding', 'playing'].includes(cur.status)) return;
  if ((cur.round || 0) !== round || E.revision(cur) !== revision) return;
  if (localMode) {
    const pid = E.currentTurnPid(cur);
    if (!pid || pid !== expectedPid || !cur.players[pid]?.bot) return;
    const action = E.botAction(cur, pid);
    if (!action) {
      if (botMayRetry(revision + ':leer')) scheduleBots();
      return;
    }
    const result = E.applyAction(cur, pid, action);
    if (!result.ok) {
      if (botMayRetry(revision + ':' + result.err)) scheduleBots();
      return;
    }
    botStrikes = 0;
    renderGame();
    scheduleBots();
    return;
  }
  if (!isHost || !roomRef || !fb) return;
  try {
    await fb.runTransaction(roomRef, state => {
      if (!state || state.hostId !== myPid || !['bidding', 'playing'].includes(state.status)) return;
      E.normalizeState(state);
      if ((state.round || 0) !== round || E.revision(state) !== revision) return;
      const pid = E.currentTurnPid(state);
      if (!pid || pid !== expectedPid || !state.players?.[pid]?.bot) return;
      const action = E.botAction(state, pid);
      if (!action) return;
      const applied = E.applyAction(state, pid, action);
      return applied.ok ? state : undefined;
    }, { applyLocally: false });
  } catch (_) {
    if (epoch === playEpoch && botMayRetry(revision + ':netz')) scheduleBots();
  }
}

// ---------- Spielfeld ----------
function activePid() { return E.currentTurnPid(cur); }
function myTurn() {
  if (!cur) return false;
  if (localMode) return activePid() === myPid;
  return activePid() === myPid;
}
function orderedOtherPlayers() {
  if (!cur?.order) return [];
  const myIndex = Math.max(0, cur.order.indexOf(myPid));
  return [1, 2, 3].map(step => cur.order[(myIndex + step) % 4]).filter(Boolean);
}
function isCaller(pid) { return cur?.contract?.caller === pid; }
function isRevealedPartner(pid) {
  const c = cur?.contract;
  if (!c || c.type !== 'ruf' || !c.partner) return false;
  if (cur.status === 'finished' || cur.rufRevealed) return pid === c.partner;
  return pid === c.partner && (cur.tricks || []).some(t => t.plays.some(p => p.pid === pid && p.card.s === c.suit && p.card.r === 'A'));
}
function bidBubble(pid) {
  if (cur?.status !== 'bidding' || cur.move?.t !== 'bid' || cur.move?.pid !== pid) return '';
  const pass = cur.move.bid?.type === 'pass';
  return `<div class="bid-bubble ${pass ? 'pass' : 'play'}">${pass ? 'Ich bin weg' : 'Ich spiele'}</div>`;
}
const OPPONENTS = [
  { key: 'left', label: 'Links', img: 'sepp' },
  { key: 'center', label: 'Mitte', img: 'vroni' },
  { key: 'right', label: 'Rechts', img: 'xaver' },
];
function renderSeats() {
  const active = activePid();
  const others = orderedOtherPlayers();
  $('seats').innerHTML = others.map((pid, i) => {
    const pos = OPPONENTS[i] || OPPONENTS[0];
    const p = cur.players[pid] || {};
    const bid = cur.bids?.[pid];
    const roles = [isCaller(pid) ? 'Ansager' : '', isRevealedPartner(pid) ? 'Partner' : ''].filter(Boolean).join(' · ');
    let state = 'bereit';
    if (pid === active) state = cur.status === 'bidding' ? 'überlegt' : 'am Zug';
    else if (cur.status === 'bidding' && bid) state = bid.type === 'pass' ? 'Ich bin weg' : 'Ich spiele';
    return `<div class="seat seat-${pos.key}${pid === active ? ' active' : ''}">
      <div class="position-label">${pos.label} · ${esc(p.name || '?')}</div>
      <div class="seat-status">${esc(state)}</div>
      <div class="seat-role">${esc(roles)}</div>
      ${bidBubble(pid)}
    </div>`;
  }).join('');
  const figures = $('opponent-figures');
  if (figures) {
    figures.innerHTML = others.map((pid, i) => {
      const pos = OPPONENTS[i] || OPPONENTS[0];
      return `<img class="opp-img opp-${pos.key}${pid === active ? ' active' : ''}" src="assets/design/${pos.img}.webp" alt="">`;
    }).join('');
  }
}
function renderScore() {
  if (!cur?.captured || !cur.contract) { $('score-strip').innerHTML = ''; return; }
  const pts = E.pointsByTeam(cur);
  if (cur.contract.type === 'ramsch') {
    $('score-strip').innerHTML = cur.order.map(pid => `<span>${esc(playerName(pid))}: ${pts[pid] || 0}</span>`).join('');
  } else {
    $('score-strip').innerHTML = `<span>Spieler: ${pts.spieler || 0}</span><span>Gegner: ${pts.gegner || 0}</span><span>Stich ${Math.min(8, (cur.tricks || []).length + 1)}/8</span>`;
  }
}
function suitMark(suit) {
  return `${E.SUIT_SYMBOLS[suit] || ''} ${E.SUIT_NAMES[suit] || ''}`.trim();
}
function gameCall(contract) {
  if (!contract) return '';
  if (contract.type === 'ramsch') return 'Ramsch · niemand hat angesagt';
  if (contract.type === 'ruf') return `Sauspiel · sucht die ${suitMark(contract.suit)}-Sau`;
  if (contract.type === 'solo') return `${suitMark(contract.suit)}-Solo`;
  if (contract.type === 'wenz') return 'Wenz';
  if (contract.type === 'farbwenz') return `${suitMark(contract.suit)}-Wenz`;
  return E.contractLabel(contract);
}
function roundCallText() {
  if (!cur) return '';
  if (cur.status === 'playing' || cur.status === 'finished') {
    const call = gameCall(cur.contract);
    if (!call) return '';
    if (!cur.contract || cur.contract.type === 'ramsch' || !cur.contract.caller) return call;
    return `${playerName(cur.contract.caller)} spielt ${call}`;
  }
  if (cur.status === 'bidding') {
    if (!cur.bestBid) return 'Ansage · wer spielt?';
    return `Ansage · ${playerName(cur.bestBid.pid)}: ${gameCall(cur.bestBid)}`;
  }
  return '';
}
function renderTable() {
  const call = roundCallText();
  const bar = $('round-call');
  bar.textContent = call;
  bar.classList.toggle('is-live', !!cur.contract && (cur.status === 'playing' || cur.status === 'finished'));
  $('contract-chip').textContent = '';
  const active = activePid();
  const mine = myTurn();
  const handBar = $('hand-bar');
  handBar.classList.toggle('active-turn', mine && cur.status === 'playing');
  handBar.dataset.turnText = cur.status === 'bidding' ? 'Du bist mit der Ansage dran' : 'Du bist am Zug';
  const banner = $('turn-banner');
  banner.classList.toggle('your-turn', mine);
  if (cur.status === 'bidding') {
    banner.textContent = mine ? 'Du bist mit der Ansage dran' : `${playerName(active)} überlegt ein Spiel …`;
  } else if (cur.status === 'playing') {
    banner.textContent = mine ? 'Du bist am Zug' : `${playerName(active)} ist am Zug`;
  } else if (cur.status === 'finished') {
    banner.textContent = 'Runde beendet';
  } else banner.textContent = '';
  $('log-line').textContent = (cur.log || []).slice(-1)[0] || '';
  if (resize3d) resize3d();
  syncTrick3d();
  renderFallbackTrick();
}
function visibleHand() {
  return (cur?.hands?.[myPid]) || [];
}
function renderHand() {
  const hand = visibleHand();
  const legal = cur.status === 'playing' && myTurn() ? E.legalPlays(hand, cur, myPid).map(E.cardId) : [];
  const box = $('hand');
  box.innerHTML = hand.map((card, i) => {
    const id = E.cardId(card);
    const playable = legal.includes(id);
    const cls = cur.status === 'playing' && myTurn() ? (playable ? 'playable' : 'unplayable') : '';
    const center = (hand.length - 1) / 2;
    const tilt = ((i - center) * 3.15).toFixed(2);
    const down = (Math.pow(Math.abs(i - center), 1.45) * 2.4).toFixed(1);
    return `<button class="hand-card ${cls}${E.isTrump(card, cur.contract) ? ' trump' : ''}" data-card="${id}" style="--tilt:${tilt}deg;--down:${down}px" aria-label="${esc(E.label(card))}">
      <img src="${cardFile(card)}" alt="" draggable="false">
    </button>`;
  }).join('');
  box.querySelectorAll('.hand-card').forEach(btn => {
    btn.addEventListener('click', () => {
      if (!myTurn() || cur.status !== 'playing') return;
      const id = btn.dataset.card;
      const card = hand.find(c => E.cardId(c) === id);
      const legalCards = E.legalPlays(hand, cur, myPid);
      if (!legalCards.some(c => E.same(c, card))) return toast('Du musst die angespielte Farbe bedienen');
      sendAction({ t: 'play', card });
    });
  });
  $('hand-count').textContent = `${hand.length} Karten`;
}
function bidButton(label, action, cls = '', disabled = false) {
  return `<button class="bid-btn ${cls}" data-bid="${encodeURIComponent(JSON.stringify(action))}" ${disabled ? 'disabled' : ''}>${label}</button>`;
}
function renderBidPanel() {
  const panel = $('bid-panel');
  if (cur.status !== 'bidding' || !myTurn()) {
    panel.classList.add('hidden');
    panel.innerHTML = '';
    return;
  }
  const hand = visibleHand();
  const validRuf = E.validRufSuits(hand);
  const prio = E.PRIORITY;
  const currentPrio = cur.bestBid ? (prio[cur.bestBid.type] || 0) : 0;
  const allowed = kind => (prio[kind] || 0) > currentPrio;
  const canPlay = ['ruf', 'farbwenz', 'wenz', 'solo'].some(kind => allowed(kind) && (kind !== 'ruf' || validRuf.length));
  const turnKey = `${cur.round || 0}:${activePid()}:${Object.keys(cur.bids || {}).length}`;
  if (bidChoiceKey !== turnKey) {
    bidChoiceKey = turnKey;
    bidChoiceOpen = false;
  }
  const best = cur.bestBid ? `<div class="bid-title sub">${esc(playerName(cur.bestBid.pid))}: ${esc(E.contractLabel(cur.bestBid))}</div>` : '';

  if (!bidChoiceOpen) {
    panel.innerHTML = `<div class="bid-title">Du bist an der Reihe</div>${best}
      <div class="bid-title sub">Wie am echten Tisch: erst sagen, ob du spielst — danach erst die Spielart wählen.</div>
      <div class="bid-choice-row">
        <button class="bid-btn pass-choice" data-pass-choice ${waiting ? 'disabled' : ''}>Ich bin weg</button>
        <button class="bid-btn strong play-choice" data-open-choice ${canPlay && !waiting ? '' : 'disabled'}>Ich spiele</button>
      </div>${canPlay ? '' : '<div class="bid-title sub">Das aktuelle Solo kann nicht überboten werden.</div>'}`;
    const passBtn = panel.querySelector('[data-pass-choice]');
    const openBtn = panel.querySelector('[data-open-choice]');
    if (passBtn) passBtn.addEventListener('click', () => sendAction({ t: 'bid', kind: 'pass' }));
    if (openBtn) openBtn.addEventListener('click', () => {
      bidChoiceOpen = true;
      renderBidPanel();
    });
    panel.classList.remove('hidden');
    return;
  }

  const rufButtons = allowed('ruf') ? validRuf.map(s => bidButton(`${E.SUIT_SYMBOLS[s]} ${E.SUIT_NAMES[s]}`, { t: 'bid', kind: 'ruf', suit: s })).join('') : '';
  const soloButtons = allowed('solo') ? E.SUITS.map(s => bidButton(`${E.SUIT_SYMBOLS[s]} ${E.SUIT_NAMES[s]}`, { t: 'bid', kind: 'solo', suit: s })).join('') : '';
  const farbwenzButtons = allowed('farbwenz') ? E.SUITS.map(s => bidButton(`${E.SUIT_SYMBOLS[s]} ${E.SUIT_NAMES[s]}`, { t: 'bid', kind: 'farbwenz', suit: s })).join('') : '';
  const rows = [];
  if (allowed('ruf')) rows.push(`<div class="bid-row"><span>Sauspiel</span><div class="bid-actions">${rufButtons || '<span>kein Rufspiel möglich</span>'}</div></div>`);
  if (allowed('solo')) rows.push(`<div class="bid-row"><span>Solo</span><div class="bid-actions">${soloButtons}</div></div>`);
  if (allowed('farbwenz')) rows.push(`<div class="bid-row"><span>Farbwenz</span><div class="bid-actions">${farbwenzButtons}</div></div>`);
  rows.push(`<div class="bid-row"><span>Spezial</span><div class="bid-actions">${allowed('wenz') ? bidButton('Wenz', { t: 'bid', kind: 'wenz' }, 'strong') : ''}${bidButton('Ich bin weg', { t: 'bid', kind: 'pass' })}</div></div>`);
  panel.innerHTML = `<div class="bid-title">Was spielst du?</div>${best}<div class="bid-groups">${rows.join('')}</div><button class="bid-btn back-choice" data-close-choice>← Zurück</button>`;
  panel.querySelectorAll('[data-bid]').forEach(btn => btn.addEventListener('click', () => {
    sendAction(JSON.parse(decodeURIComponent(btn.dataset.bid)));
  }));
  const back = panel.querySelector('[data-close-choice]');
  if (back) back.addEventListener('click', () => {
    bidChoiceOpen = false;
    renderBidPanel();
  });
  panel.classList.remove('hidden');
}
function renderEnd() {
  if (cur.status !== 'finished' || !cur.result) {
    if (cur.status !== 'finished') endShownFor = '';
    hide('modal-end');
    return;
  }
  const key = E.revision(cur) + (cur.result.text || '');
  if (endShownFor === key) return;
  endShownFor = key;
  $('end-title').textContent = cur.result.text;
  let details = '';
  if (cur.result.mode === 'ramsch') {
    details = cur.result.rows.map(row => `<div><strong>${esc(playerName(row.pid))}</strong>: ${row.points} Augen</div>`).join('');
  } else {
    details = `<div>Spielerpartei: <strong>${cur.result.spieler}</strong> Augen</div><div>Gegenpartei: <strong>${cur.result.gegner}</strong> Augen</div>`;
    if (cur.result.partner) details += `<div>Partner: <strong>${esc(playerName(cur.result.partner))}</strong></div>`;
    if (cur.result.schwarz) details += '<div>Schwarz — kein Stich abgegeben</div>';
    else if (cur.result.schneider) details += '<div>Schneider</div>';
  }
  $('end-details').innerHTML = details;
  $('btn-again').disabled = !localMode && !isHost;
  $('btn-again').textContent = localMode || isHost ? 'Nächste Runde' : 'Warte auf den Host';
  show('modal-end');
}
function renderGame() {
  if (!cur) return;
  renderSeats();
  renderScore();
  renderTable();
  renderBidPanel();
  renderHand();
  renderEnd();
}

// ---------- 3D-Karten aus den Blender-GLBs ----------
let THREE = null, GLTFLoader = null, renderer = null, scene = null, camera = null, trickGroup = null, resize3d = null;
let threeFailed = false, threeInit = false;
const modelCache = new Map();
// Flache, gross beschriftete Stichkarten sind wie bei etablierten Schafkopf-
// Apps die primaere Leseebene. Die 3D-Karten bleiben als Assets erhalten,
// werden aber nicht zusaetzlich darueber gelegt.
const USE_3D_TRICK_CARDS = false;
async function init3d() {
  if (threeInit || threeFailed) return;
  threeInit = true;
  try {
    THREE = await import('three');
    ({ GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js'));
    const canvas = $('table-3d');
    renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(40, 1, .1, 20);
    camera.position.set(0, 3.05, -3.18);
    camera.lookAt(0, 0, 0);
    scene.add(new THREE.AmbientLight(0xfff3d0, 1.35));
    const key = new THREE.DirectionalLight(0xffe1a3, 2.2);
    key.position.set(-2, 4, 3);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.left = -4;
    key.shadow.camera.right = 4;
    key.shadow.camera.top = 4;
    key.shadow.camera.bottom = -4;
    scene.add(key);
    const fill = new THREE.DirectionalLight(0xb9d7ff, .7);
    fill.position.set(2, 1, 3);
    scene.add(fill);
    new GLTFLoader().load('assets/models/biergarten-table.glb', gltf => {
      const table = gltf.scene;
      table.position.y = -.025;
      table.position.z = -.7;
      table.scale.x = 1.42;
      table.scale.z = 1.08;
      table.traverse(o => { if (o.isMesh) o.receiveShadow = true; });
      scene.add(table);
    }, undefined, () => {});
    trickGroup = new THREE.Group();
    trickGroup.position.z = 0;
    scene.add(trickGroup);
    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      renderer.setSize(rect.width, rect.height, false);
      camera.aspect = Math.max(.3, rect.width / Math.max(1, rect.height));
      camera.updateProjectionMatrix();
    };
    resize3d = resize;
    addEventListener('resize', resize);
    resize();
    const animate = () => { requestAnimationFrame(animate); if (renderer) renderer.render(scene, camera); };
    animate();
    syncTrick3d(true);
  } catch (e) {
    threeFailed = true;
    $('trick-fallback').classList.add('no3d');
  }
}
function loadModel(card) {
  const id = E.cardId(card);
  if (!modelCache.has(id)) {
    modelCache.set(id, new Promise(resolve => {
      new GLTFLoader().load(modelFile(card), gltf => resolve(gltf.scene), undefined, () => resolve(null));
    }));
  }
  return modelCache.get(id);
}
function trickToShow() {
  if (!cur) return null;
  if (cur.trick && cur.trick.plays.length) return cur.trick;
  if (cur.lastTrick && cur.status === 'playing') return cur.lastTrick;
  return cur.trick;
}
async function syncTrick3d(force = false) {
  if (!renderer || !trickGroup || !cur) return;
  if (!USE_3D_TRICK_CARDS) {
    while (trickGroup.children.length) trickGroup.remove(trickGroup.children[0]);
    return;
  }
  const trick = trickToShow();
  const key = trick ? trick.plays.map(p => p.pid + E.cardId(p.card)).join('|') + ':' + trick.plays.length : 'empty';
  if (!force && trickGroup.userData.key === key) return;
  trickGroup.userData.key = key;
  while (trickGroup.children.length) trickGroup.remove(trickGroup.children[0]);
  if (!trick) return;
  const myIndex = Math.max(0, cur.order.indexOf(myPid));
  const positions = [
    { x: .22, y: -.82, r: -5 }, { x: -.88, y: -.08, r: 11 },
    { x: -.12, y: .05, r: 4 }, { x: .91, y: -.04, r: -12 },
  ];
  await Promise.all(trick.plays.map(async (play, n) => {
    const model = await loadModel(play.card);
    if (!model || trickGroup.userData.key !== key) return;
    const obj = model.clone(true);
    obj.traverse(o => { if (o.isMesh) o.castShadow = true; });
    const rel = (cur.order.indexOf(play.pid) - myIndex + 4) % 4;
    const pos = positions[rel];
    const portraitScale = camera && camera.aspect < .78 ? .84 : (camera && camera.aspect < 1.12 ? 1.04 : 1.3);
    obj.scale.setScalar(portraitScale);
    obj.position.set(pos.x, .018 * n, pos.y);
    obj.rotation.y = (pos.r * Math.PI) / 180;
    trickGroup.add(obj);
  }));
}
function renderFallbackTrick() {
  const box = $('trick-fallback');
  const trick = trickToShow();
  if (!trick || !trick.plays.length) {
    if (box.dataset.trickKey !== 'empty') box.innerHTML = '';
    box.dataset.trickKey = 'empty';
    return;
  }
  const key = trick.plays.map(p => `${p.pid}:${E.cardId(p.card)}`).join('|') + `:${trick.winner || ''}`;
  if (box.dataset.trickKey === key) return;
  box.dataset.trickKey = key;
  const rotations = ['-4deg', '7deg', '-2deg', '-7deg'];
  const myIndex = Math.max(0, cur.order.indexOf(myPid));
  const relOf = pid => (cur.order.indexOf(pid) - myIndex + 4) % 4;
  const winnerRel = trick.winner ? relOf(trick.winner) : 0;
  box.innerHTML = trick.plays.map(p => {
    const rel = relOf(p.pid);
    const winner = trick.winner === p.pid ? ' · Stich' : '';
    const collecting = trick.winner ? ` collecting collect-to-${winnerRel}` : '';
    return `<div class="played-card trick-pos-${rel}${trick.winner === p.pid ? ' winner' : ''}${collecting}" style="--rot:${rotations[rel]}">
      <img src="${cardFile(p.card)}" alt="${esc(E.label(p.card))}">
      <span>${esc(playerName(p.pid))}${winner}</span>
    </div>`;
  }).join('');
}

// ---------- Start / lokale Runde ----------
function startBots() {
  stopSchedulers();
  dismissEnd();
  myPid = 'me';
  cur = {
    status: 'lobby',
    players: {
      me: { name: myName, connected: true },
      bot1: { name: 'Sepp', bot: true, connected: true },
      bot2: { name: 'Vroni', bot: true, connected: true },
      bot3: { name: 'Xaver', bot: true, connected: true },
    },
    order: ['me', 'bot1', 'bot2', 'bot3'],
  };
  localMode = true;
  soloMode = true;
  E.deal(cur);
  showScreen('screen-game');
  renderGame();
  scheduleBots();
}
async function nextRound() {
  if (nextRoundBusy) return;
  if (!cur || cur.status !== 'finished') {
    dismissEnd();
    return;
  }
  nextRoundBusy = true;
  const again = $('btn-again');
  if (again) again.disabled = true;
  const wasLocal = localMode;
  const wasHost = isHost;
  stopSchedulers();
  dismissEnd();
  const epoch = playEpoch;
  try {
    if (wasLocal) {
      E.deal(cur);
      if (epoch !== playEpoch) return;
      renderGame();
      scheduleBots();
      return;
    }
    if (!wasHost || !roomRef || !fb) return;
    const fresh = await fb.get(roomRef);
    if (epoch !== playEpoch || !cur) return;
    if (!fresh.exists()) {
      toast('Der Raum ist nicht mehr da.');
      return;
    }
    const state = fresh.val();
    E.normalizeState(state);
    state.actions = null;
    E.deal(state);
    await fb.set(roomRef, state);
  } catch (_) {
    if (epoch === playEpoch && cur && cur.status === 'finished') {
      endShownFor = '';
      renderEnd();
      toast('Nächste Runde konnte nicht gestartet werden.');
    }
  } finally {
    nextRoundBusy = false;
  }
}
function leaveRoom(silent = false) {
  stopSchedulers();
  dismissEnd();
  if (roomRef && fb && myPid) {
    fb.update(fb.child(roomRef, 'players/' + myPid), { connected: false }).catch(() => {});
    fb.off(roomRef);
  }
  roomRef = null; roomCode = null; joined = false; isHost = false; cur = null;
  localMode = false; soloMode = false;
  if (!silent) showScreen('screen-start');
}

// ---------- Events ----------
function bind() {
  const saved = localStorage.getItem('schafkopf-name');
  if (saved) $('input-name').value = saved;
  const readName = () => {
    myName = $('input-name').value.trim() || 'Spieler';
    localStorage.setItem('schafkopf-name', myName);
    err('');
  };
  $('btn-bots').addEventListener('click', () => { readName(); startBots(); });
  $('btn-create').addEventListener('click', () => { readName(); createRoom().catch(e => err(e.message || 'Raum konnte nicht erstellt werden')); });
  $('btn-join').addEventListener('click', () => { readName(); joinRoom($('input-code').value).catch(e => err(e.message || 'Beitritt fehlgeschlagen')); });
  $('input-code').addEventListener('keydown', e => { if (e.key === 'Enter') $('btn-join').click(); });
  $('btn-copy').addEventListener('click', async () => {
    const url = new URL(location.href);
    url.searchParams.set('raum', roomCode);
    await navigator.clipboard.writeText(url.href).catch(() => {});
    toast('Link kopiert');
  });
  $('btn-start-game').addEventListener('click', hostStartGame);
  $('btn-leave-lobby').addEventListener('click', () => leaveRoom());
  $('btn-leave-game').addEventListener('click', () => leaveRoom());
  $('btn-end-leave').addEventListener('click', () => leaveRoom());
  $('btn-again').addEventListener('click', nextRound);
  const params = new URLSearchParams(location.search);
  if (params.get('raum')) {
    $('input-code').value = params.get('raum').toUpperCase();
  }
}

bind();
if (USE_3D_TRICK_CARDS) init3d();
