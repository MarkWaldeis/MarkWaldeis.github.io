// Schafkopf-Regelwerk — ohne UI, ohne Firebase. Läuft im Browser und in Node.
const SchafkopfEngine = (() => {
  const SUITS = ['E', 'G', 'H', 'S'];
  const SUIT_NAMES = { E: 'Eichel', G: 'Gras', H: 'Herz', S: 'Schellen' };
  const SUIT_SYMBOLS = { E: '🌰', G: '🍃', H: '♥', S: '🔔' };
  const RANKS = ['7', '8', '9', '10', 'U', 'O', 'K', 'A'];
  const RANK_NAMES = { '7': '7', '8': '8', '9': '9', '10': '10', U: 'Unter', O: 'Ober', K: 'König', A: 'Ass' };
  const VALUES = { '7': 0, '8': 0, '9': 0, '10': 10, U: 2, O: 3, K: 4, A: 11 };
  const NORMAL_ORDER = ['A', '10', 'K', 'O', '9', '8', '7'];
  const TRUMP_ORDER = ['A', '10', 'K', '9', '8', '7'];
  const FARWENZ_TRUMP_ORDER = ['A', '10', 'K', 'O', '9', '8', '7'];
  const FIGURE_ORDER = { E: 0, G: 1, H: 2, S: 3 };
  const CONTRACT_NAMES = { ruf: 'Rufspiel', solo: 'Farbsolo', wenz: 'Wenz', farbwenz: 'Farbwenz', ramsch: 'Ramsch' };
  const PRIORITY = { pass: 0, ruf: 1, farbwenz: 2, wenz: 3, solo: 4 };

  function cardId(card) { return card.s + card.r; }
  function same(a, b) { return a && b && cardId(a) === cardId(b); }
  function buildDeck() {
    const out = [];
    for (const s of SUITS) for (const r of RANKS) out.push({ s, r });
    return out;
  }
  function shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  function log(state, msg) {
    state.log = state.log || [];
    state.log.push(msg);
    if (state.log.length > 40) state.log.shift();
  }
  function name(state, pid) { return (state.players[pid] && state.players[pid].name) || '?'; }
  function revision(state) { return `${state.round || 0}:${state.move?.n || 0}`; }
  function setMove(state, pid, t, extra) {
    state.move = Object.assign({ n: (state.move ? state.move.n : 0) + 1, pid, t }, extra || {});
    return state.move;
  }

  function contractPriority(contract) {
    return contract && contract.type ? (PRIORITY[contract.type] || 0) : 0;
  }
  function trumpSuit(contract) {
    if (!contract) return 'H';
    if (contract.type === 'solo' || contract.type === 'farbwenz') return contract.suit || 'H';
    return 'H';
  }
  function isWenz(contract) { return contract && contract.type === 'wenz'; }
  function isFarbwenz(contract) { return contract && contract.type === 'farbwenz'; }
  function isTrump(card, contract) {
    if (!contract) return false;
    if (isWenz(contract)) return card.r === 'U';
    if (isFarbwenz(contract)) return card.r === 'U' || card.s === trumpSuit(contract);
    return card.r === 'O' || card.r === 'U' || card.s === trumpSuit(contract);
  }
  function trumpIndex(card, contract) {
    if (!isTrump(card, contract)) return -1;
    if (isFarbwenz(contract)) {
      if (card.r === 'U') return FIGURE_ORDER[card.s];
      return 4 + FARWENZ_TRUMP_ORDER.indexOf(card.r);
    }
    if (isWenz(contract)) return FIGURE_ORDER[card.s];
    if (card.r === 'O') return FIGURE_ORDER[card.s];
    if (card.r === 'U') return 4 + FIGURE_ORDER[card.s];
    return 8 + TRUMP_ORDER.indexOf(card.r);
  }
  function suitRankIndex(card, contract) {
    if (isWenz(contract) && card.r === 'O') return NORMAL_ORDER.indexOf(card.r);
    return NORMAL_ORDER.indexOf(card.r);
  }
  function effectiveSuit(card, contract) {
    return isTrump(card, contract) ? 'T' : card.s;
  }
  function compareCards(a, b, ledSuit, contract) {
    // positive: a schlägt b im aktuellen Stich
    const ai = trumpIndex(a, contract), bi = trumpIndex(b, contract);
    if (ai >= 0 || bi >= 0) {
      if (ai < 0) return -1;
      if (bi < 0) return 1;
      return bi - ai;
    }
    if (a.s !== b.s) return a.s === ledSuit ? 1 : -1;
    return suitRankIndex(b, contract) - suitRankIndex(a, contract);
  }
  function rufAce(state) {
    const c = state.contract;
    return c && c.type === 'ruf' ? { s: c.suit, r: 'A' } : null;
  }
  function isRufColor(card, contract) {
    return contract && contract.type === 'ruf' && card.s === contract.suit && !isTrump(card, contract);
  }
  function legalPlays(hand, state, pid) {
    const contract = state.contract;
    if (!contract) return hand.slice();
    if (!pid && state.hands) pid = Object.keys(state.hands).find(id => state.hands[id] === hand);
    const leading = !state.trick || !state.trick.plays || !state.trick.plays.length;
    let base;
    let ledEff = null;
    if (leading) base = hand.slice();
    else {
      const led = state.trick.plays[0].card;
      ledEff = effectiveSuit(led, contract);
      const follow = hand.filter(c => effectiveSuit(c, contract) === ledEff);
      base = follow.length ? follow : hand.slice();
    }

    // Gebundene Ruf-Sau: Sie muss beim Suchen fallen, darf nicht abgeworfen
    // werden und der Gerufene darf nur mit mindestens vier Ruffarben davonlaufen.
    const aceSpec = rufAce(state);
    if (aceSpec && pid === contract.partner && !state.rufAceFree) {
      const ace = hand.find(c => same(c, aceSpec));
      if (ace) {
        const rufCount = hand.filter(c => isRufColor(c, contract)).length;
        if (!leading && ledEff === contract.suit) return [ace];
        if (leading) {
          return base.filter(c => same(c, ace) || !isRufColor(c, contract) || rufCount >= 4);
        }
        if ((state.tricks || []).length < 7) {
          const withoutAce = base.filter(c => !same(c, ace));
          if (withoutAce.length) return withoutAce;
        }
      }
    }
    return base;
  }
  function trickWinner(plays, contract) {
    let best = plays[0];
    const ledEff = effectiveSuit(plays[0].card, contract);
    for (const play of plays.slice(1)) {
      if (compareCards(play.card, best.card, ledEff, contract) > 0) best = play;
    }
    return best;
  }
  function trickPoints(plays) {
    return plays.reduce((sum, p) => sum + VALUES[p.card.r], 0);
  }
  function label(card) {
    return `${SUIT_NAMES[card.s]} ${RANK_NAMES[card.r]}`;
  }
  function shortLabel(card) {
    return `${SUIT_SYMBOLS[card.s]} ${card.r}`;
  }
  function contractLabel(contract) {
    if (!contract) return 'Noch keine Ansage';
    if (contract.type === 'ruf') return `Rufspiel: ${SUIT_NAMES[contract.suit]} wird gerufen`;
    if (contract.type === 'solo') return `${SUIT_NAMES[contract.suit]}-Solo`;
    if (contract.type === 'wenz') return 'Wenz';
    if (contract.type === 'farbwenz') return `${SUIT_NAMES[contract.suit]}-Wenz`;
    if (contract.type === 'ramsch') return 'Ramsch';
    return CONTRACT_NAMES[contract.type] || contract.type;
  }

  function validRufSuits(hand) {
    return SUITS.filter(s => s !== 'H' && !hand.some(c => c.s === s && c.r === 'A') && hand.some(c => c.s === s && c.r !== 'O' && c.r !== 'U'));
  }
  function normalizeBid(action) {
    if (!action || action.t !== 'bid') return null;
    if (action.kind === 'pass') return { type: 'pass' };
    if (action.kind === 'ruf' && SUITS.includes(action.suit) && action.suit !== 'H') return { type: 'ruf', suit: action.suit };
    if (action.kind === 'solo' && SUITS.includes(action.suit)) return { type: 'solo', suit: action.suit };
    if (action.kind === 'wenz') return { type: 'wenz' };
    if (action.kind === 'farbwenz' && SUITS.includes(action.suit)) return { type: 'farbwenz', suit: action.suit };
    return null;
  }

  function deal(state) {
    const deck = shuffle(buildDeck());
    state.status = 'bidding';
    state.round = (state.round || 0) + 1;
    state.dealer = ((state.dealer ?? -1) + 1) % state.order.length;
    state.hands = {};
    for (const pid of state.order) state.hands[pid] = deck.splice(0, 8);
    state.bids = {};
    state.bidTurn = (state.dealer + 1) % 4;
    state.bestBid = null;
    state.contract = null;
    state.trick = null;
    state.leader = (state.dealer + 1) % 4;
    state.tricks = [];
    state.lastTrick = null;
    state.captured = {};
    state.scores = {};
    state.result = null;
    state.rufAceFree = false;
    state.rufRevealed = false;
    state.move = null;
    state.log = [`Runde ${state.round}: Karten werden gegeben`];
    for (const pid of state.order) sortHand(state.hands[pid], { type: 'ruf', suit: 'E' });
    return state;
  }

  function sortHand(hand, contract) {
    const key = c => {
      const ti = contract ? trumpIndex(c, contract) : -1;
      if (ti >= 0) return -100 + ti;
      const suitBase = { E: 30, G: 50, H: 10, S: 70 }[c.s] || 90;
      return suitBase + suitRankIndex(c, contract || {});
    };
    hand.sort((a, b) => key(a) - key(b));
    return hand;
  }

  function finishBidding(state) {
    const bid = state.bestBid;
    if (!bid || bid.type === 'pass') {
      state.contract = { type: 'ramsch', caller: null };
      log(state, 'Alle passen — Ramsch!');
    } else {
      state.contract = { ...bid };
      state.contract.caller = bid.pid;
      if (bid.type === 'ruf') {
        const ace = { s: bid.suit, r: 'A' };
        state.contract.partner = state.order.find(pid => pid !== bid.pid && state.hands[pid].some(c => same(c, ace)));
      }
      log(state, `${name(state, bid.pid)} sagt ${contractLabel(state.contract)} an`);
    }
    state.status = 'playing';
    state.trick = { leader: state.order[state.leader], plays: [] };
    for (const pid of state.order) sortHand(state.hands[pid], state.contract);
  }

  function normalizeState(state) {
    // Firebase lässt leere Objekte/Arrays beim Speichern weg.
    state.bids = state.bids || {};
    state.tricks = state.tricks || [];
    state.captured = state.captured || {};
    state.log = state.log || [];
    if (state.trick && !Array.isArray(state.trick.plays)) state.trick.plays = [];
  }

  function applyAction(state, pid, action) {
    if (!state || !state.order || !state.order.includes(pid)) return { ok: false, err: 'Kein Spieler' };
    normalizeState(state);
    if (action.revision != null && action.revision !== revision(state)) return { ok: false, err: 'Dieser Zug ist nicht mehr aktuell' };

    if (state.status === 'bidding') {
      if (action.t !== 'bid') return { ok: false, err: 'Zuerst muss ein Spiel angesagt werden' };
      if (state.order[state.bidTurn] !== pid) return { ok: false, err: 'Nicht deine Ansage' };
      const bid = normalizeBid(action);
      if (!bid) return { ok: false, err: 'Ungültige Ansage' };
      if (bid.type === 'ruf') {
        if (!validRufSuits(state.hands[pid]).includes(bid.suit)) return { ok: false, err: 'Dieses Ass darfst du nicht rufen' };
      }
      if (state.bestBid && contractPriority(bid) <= contractPriority(state.bestBid) && bid.type !== 'pass') {
        return { ok: false, err: 'Diese Ansage übertrumpft das aktuelle Spiel nicht' };
      }
      state.bids[pid] = bid;
      if (bid.type !== 'pass') state.bestBid = { ...bid, pid };
      setMove(state, pid, 'bid', { bid });
      log(state, `${name(state, pid)}: ${bid.type === 'pass' ? 'weg' : contractLabel(bid)}`);
      if (Object.keys(state.bids).length >= 4) finishBidding(state);
      else state.bidTurn = (state.bidTurn + 1) % 4;
      return { ok: true };
    }

    if (state.status !== 'playing') return { ok: false, err: 'Spiel läuft nicht' };
    if (action.t !== 'play') return { ok: false, err: 'Unbekannte Aktion' };
    const trick = state.trick;
    const nextPid = trick.plays.length ? null : trick.leader;
    const expected = trick.plays.length ? nextPlayerForTrick(state) : nextPid;
    if (pid !== expected) return { ok: false, err: 'Nicht dein Zug' };
    const hand = state.hands[pid];
    const idx = hand.findIndex(c => same(c, action.card));
    if (idx < 0) return { ok: false, err: 'Karte nicht auf der Hand' };
    const legal = legalPlays(hand, state, pid);
    if (!legal.some(c => same(c, hand[idx]))) return { ok: false, err: 'Du musst die angespielte Farbe bedienen' };
    const wasLeading = !trick.plays.length;
    const rufCountBefore = state.contract && state.contract.type === 'ruf' ? hand.filter(c => isRufColor(c, state.contract)).length : 0;
    const card = hand.splice(idx, 1)[0];
    trick.plays.push({ pid, card });
    if (state.contract && state.contract.type === 'ruf' && pid === state.contract.partner) {
      const aceSpec = rufAce(state);
      if (same(card, aceSpec)) {
        state.rufAceFree = true;
        state.rufRevealed = true;
      } else if (wasLeading && isRufColor(card, state.contract) && rufCountBefore >= 4) {
        state.rufAceFree = true;
        state.rufRevealed = true;
        log(state, `${name(state, pid)} läuft mit der Ruffarbe davon`);
      }
    }
    setMove(state, pid, 'play', { card });
    log(state, `${name(state, pid)} legt ${label(card)}`);

    if (trick.plays.length === 4) {
      const won = trickWinner(trick.plays, state.contract);
      const pts = trickPoints(trick.plays);
      state.captured[won.pid] = (state.captured[won.pid] || []).concat(trick.plays.map(p => p.card));
      const finished = { plays: trick.plays.slice(), winner: won.pid, points: pts };
      state.tricks.push(finished);
      state.lastTrick = finished;
      log(state, `${name(state, won.pid)} nimmt den Stich (${pts} Augen)`);
      setMove(state, won.pid, 'trick', { points: pts });
      if (state.tricks.length >= 8) finishGame(state);
      else state.trick = { leader: won.pid, plays: [] };
    }
    return { ok: true };
  }

  function nextPlayerForTrick(state) {
    if (!state.trick || !state.trick.plays || !state.trick.plays.length) return state.trick && state.trick.leader;
    const last = state.trick.plays[state.trick.plays.length - 1].pid;
    return state.order[(state.order.indexOf(last) + 1) % 4];
  }
  function currentTurnPid(state) {
    if (state.status === 'bidding') return state.order[state.bidTurn];
    if (state.status !== 'playing') return null;
    return nextPlayerForTrick(state);
  }

  function teamOf(state, pid) {
    const c = state.contract;
    if (!c) return pid;
    if (c.type === 'ruf') return (pid === c.caller || pid === c.partner) ? 'spieler' : 'gegner';
    if (c.type === 'ramsch') return pid;
    return pid === c.caller ? 'spieler' : 'gegner';
  }
  function pointsByTeam(state) {
    const out = {};
    for (const [pid, cards] of Object.entries(state.captured || {})) {
      const team = teamOf(state, pid);
      out[team] = (out[team] || 0) + cards.reduce((sum, c) => sum + VALUES[c.r], 0);
    }
    return out;
  }
  function tricksByTeam(state) {
    const out = {};
    for (const trick of state.tricks || []) {
      const team = teamOf(state, trick.winner);
      out[team] = (out[team] || 0) + 1;
    }
    return out;
  }
  function finishGame(state) {
    state.status = 'finished';
    state.trick = null;
    const pts = pointsByTeam(state);
    const tricks = tricksByTeam(state);
    const c = state.contract;
    let result;
    if (c.type === 'ramsch') {
      const rows = state.order.map(pid => ({ pid, points: pts[pid] || 0 }));
      rows.sort((a, b) => b.points - a.points);
      result = { mode: 'ramsch', rows, loser: rows[0].pid, text: `${name(state, rows[0].pid)} verliert den Ramsch mit ${rows[0].points} Augen` };
    } else {
      const spieler = pts.spieler || 0;
      const gegner = pts.gegner || 0;
      const won = spieler >= 61;
      const schneider = won ? gegner < 30 : spieler <= 30;
      const schwarz = won ? (tricks.gegner || 0) === 0 : (tricks.spieler || 0) === 0;
      result = {
        mode: c.type,
        spieler,
        gegner,
        won,
        schneider,
        schwarz,
        caller: c.caller,
        partner: c.partner || null,
        text: won
          ? (c.partner
            ? `${name(state, c.caller)} und ${name(state, c.partner)} gewinnen mit ${spieler} Augen${schwarz ? ' schwarz' : schneider ? ' schneider' : ''}`
            : `${name(state, c.caller)} gewinnt mit ${spieler} Augen${schwarz ? ' schwarz' : schneider ? ' schneider' : ''}`)
          : `Die Gegenpartei gewinnt — Spielerpartei nur ${spieler} Augen`,
      };
    }
    state.result = result;
    log(state, result.text);
  }

  function handStrength(hand) {
    const high = hand.filter(c => c.r === 'O' || c.r === 'U').length;
    const hearts = hand.filter(c => c.s === 'H').length;
    const aces = hand.filter(c => c.r === 'A').length;
    const tens = hand.filter(c => c.r === '10').length;
    return high * 3 + hearts + aces * 2 + tens;
  }
  function botBid(state, pid) {
    const hand = state.hands[pid];
    const strength = handStrength(hand);
    const current = contractPriority(state.bestBid);
    if (strength >= 15 && current < PRIORITY.solo) {
      const counts = Object.fromEntries(SUITS.map(s => [s, hand.filter(c => c.s === s || c.r === 'O' || c.r === 'U').length]));
      const suit = SUITS.reduce((best, s) => counts[s] > counts[best] ? s : best, 'H');
      if (counts[suit] >= 6) return { t: 'bid', kind: 'solo', suit };
    }
    if (strength >= 14 && current < PRIORITY.wenz && hand.filter(c => c.r === 'U').length >= 3) return { t: 'bid', kind: 'wenz' };
    if (strength >= 13 && current < PRIORITY.farbwenz && hand.filter(c => c.r === 'U').length >= 2) {
      const counts = Object.fromEntries(SUITS.map(s => [s, hand.filter(c => c.s === s || c.r === 'U').length]));
      const suit = SUITS.reduce((best, s) => counts[s] > counts[best] ? s : best, 'H');
      if (counts[suit] >= 6) return { t: 'bid', kind: 'farbwenz', suit };
    }
    if (strength >= 7 && current < PRIORITY.ruf) {
      const valid = validRufSuits(hand);
      if (valid.length) return { t: 'bid', kind: 'ruf', suit: valid[0] };
    }
    return { t: 'bid', kind: 'pass' };
  }
  function cardCost(card, contract) {
    if (isTrump(card, contract)) return 100 + VALUES[card.r] * 2 + (20 - trumpIndex(card, contract));
    return VALUES[card.r] * 10 + (8 - suitRankIndex(card, contract));
  }
  function cheapest(cards, contract) {
    return cards.reduce((low, c) => cardCost(c, contract) < cardCost(low, contract) ? c : low, cards[0]);
  }
  function botPlay(state, pid) {
    const hand = state.hands[pid];
    const legal = legalPlays(hand, state, pid);
    if (!legal.length) return null;
    const trick = state.trick;
    if (!trick.plays.length) {
      const nonTrump = legal.filter(c => !isTrump(c, state.contract));
      const aces = nonTrump.filter(c => c.r === 'A');
      if (aces.length && Math.random() < 0.28) return cheapest(aces, state.contract);
      const pool = nonTrump.length && Math.random() < 0.72 ? nonTrump : legal;
      return cheapest(pool, state.contract);
    }
    const ledEff = effectiveSuit(trick.plays[0].card, state.contract);
    const best = trickWinner(trick.plays, state.contract);
    const winners = legal.filter(c => compareCards(c, best.card, ledEff, state.contract) > 0);
    const losers = legal.filter(c => compareCards(c, best.card, ledEff, state.contract) <= 0);
    const partnerWinning = state.contract.type !== 'ramsch' && best.pid !== pid && teamOf(state, best.pid) === teamOf(state, pid);
    if (partnerWinning) return cheapest(losers.length ? losers : legal, state.contract);
    const trickValue = trickPoints(trick.plays);
    const shouldWin = winners.length && (trickValue >= 10 || Math.random() < 0.62);
    if (shouldWin) return cheapest(winners, state.contract);
    return cheapest(losers.length ? losers : legal, state.contract);
  }
  function botAction(state, pid) {
    if (state.status === 'bidding') return botBid(state, pid);
    const card = botPlay(state, pid);
    return card ? { t: 'play', card } : null;
  }

  return {
    SUITS, SUIT_NAMES, SUIT_SYMBOLS, RANKS, RANK_NAMES, VALUES, CONTRACT_NAMES, PRIORITY,
    buildDeck, cardId, same, revision, deal, applyAction, legalPlays, currentTurnPid,
    isTrump, trumpIndex, effectiveSuit, compareCards, trickWinner, trickPoints,
    validRufSuits, handStrength, botAction, label, shortLabel, contractLabel, sortHand,
    pointsByTeam, teamOf, normalizeState,
  };
})();

if (typeof module !== 'undefined') module.exports = SchafkopfEngine;
