const assert = require('assert');
const E = require('./schafkopf-engine.js');

function state() {
  return {
    players: {
      a: { name: 'Anna' }, b: { name: 'Ben' }, c: { name: 'Clara' }, d: { name: 'David' },
    },
    order: ['a', 'b', 'c', 'd'],
    status: 'lobby',
  };
}
function dealFixed() {
  const st = state();
  // deal() nutzt Zufall, danach Haende fuer reproduzierbare Tests festlegen
  E.deal(st);
  st.hands = {
    a: [{s:'E',r:'A'},{s:'G',r:'A'},{s:'H',r:'10'},{s:'H',r:'K'},{s:'S',r:'9'},{s:'E',r:'8'},{s:'G',r:'7'},{s:'S',r:'7'}],
    b: [{s:'E',r:'O'},{s:'G',r:'U'},{s:'H',r:'A'},{s:'S',r:'A'},{s:'E',r:'10'},{s:'G',r:'10'},{s:'S',r:'10'},{s:'H',r:'8'}],
    c: [{s:'G',r:'O'},{s:'H',r:'O'},{s:'S',r:'O'},{s:'H',r:'U'},{s:'H',r:'9'},{s:'E',r:'9'},{s:'G',r:'8'},{s:'S',r:'8'}],
    d: [{s:'E',r:'U'},{s:'G',r:'U'},{s:'S',r:'U'},{s:'H',r:'7'},{s:'E',r:'K'},{s:'G',r:'K'},{s:'S',r:'K'},{s:'E',r:'7'}],
  };
  return st;
}

assert.strictEqual(E.buildDeck().length, 32);
assert.strictEqual(new Set(E.buildDeck().map(E.cardId)).size, 32);

const cRuf = { type: 'ruf', suit: 'E' };
assert.strictEqual(E.isTrump({s:'H',r:'7'}, cRuf), true);
assert.strictEqual(E.isTrump({s:'E',r:'O'}, cRuf), true);
assert.strictEqual(E.isTrump({s:'E',r:'A'}, cRuf), false);
assert(E.trumpIndex({s:'E',r:'O'}, cRuf) < E.trumpIndex({s:'S',r:'O'}, cRuf));
assert(E.compareCards({s:'H',r:'7'}, {s:'E',r:'A'}, 'E', cRuf) > 0);

const legalState = { contract: cRuf, trick: { plays: [{ pid: 'x', card: {s:'E',r:'K'} }] } };
const hand = [{s:'E',r:'9'}, {s:'E',r:'O'}, {s:'S',r:'A'}];
assert.deepStrictEqual(E.legalPlays(hand, legalState).map(E.cardId), ['E9']);

const winner = E.trickWinner([
  {pid:'a',card:{s:'E',r:'A'}},
  {pid:'b',card:{s:'E',r:'10'}},
  {pid:'c',card:{s:'H',r:'7'}},
  {pid:'d',card:{s:'S',r:'A'}},
], cRuf);
assert.strictEqual(winner.pid, 'c');

const st = dealFixed();
assert.strictEqual(st.status, 'bidding');
assert.strictEqual(E.currentTurnPid(st), 'b');
let r = E.applyAction(st, 'b', {t:'bid',kind:'pass'});
assert.strictEqual(r.ok, true);
r = E.applyAction(st, 'c', {t:'bid',kind:'ruf',suit:'H'});
assert.strictEqual(r.ok, false); // Herz kann nicht gerufen werden
r = E.applyAction(st, 'c', {t:'bid',kind:'pass'});
assert.strictEqual(r.ok, true);
r = E.applyAction(st, 'd', {t:'bid',kind:'pass'});
assert.strictEqual(r.ok, true);
r = E.applyAction(st, 'a', {t:'bid',kind:'ruf',suit:'S'});
assert.strictEqual(r.ok, true);
assert.strictEqual(st.status, 'playing');
assert.strictEqual(st.contract.partner, 'b');

// Pflicht: Trumpf muss bedient werden.
st.trick = { leader: 'b', plays: [] };
r = E.applyAction(st, 'b', {t:'play',card:{s:'H',r:'A'}});
assert.strictEqual(r.ok, true);
r = E.applyAction(st, 'c', {t:'play',card:{s:'E',r:'9'}});
assert.strictEqual(r.ok, false);



// Farbwenz: nur Unter stehen ueber der Trumpffarbe, Ober sind normale Trumpf-
// bzw. Farbkarten und Solo ist offiziell hoeherwertig als Wenz.
const cFw = { type: 'farbwenz', suit: 'E' };
assert.strictEqual(E.isTrump({s:'E',r:'U'}, cFw), true);
assert.strictEqual(E.isTrump({s:'E',r:'O'}, cFw), true);
assert.strictEqual(E.isTrump({s:'G',r:'O'}, cFw), false);
assert(E.trumpIndex({s:'E',r:'U'}, cFw) < E.trumpIndex({s:'E',r:'A'}, cFw));
assert(E.compareCards({s:'E',r:'K'}, {s:'E',r:'O'}, 'E', cFw) > 0);
assert(E.PRIORITY.solo > E.PRIORITY.wenz);

// Gebundene Ruf-Sau: Suchen, Abwerfen und Davonlaufen.
const aceState = {
  contract: { type: 'ruf', suit: 'E', partner: 'p' },
  hands: { p: [{s:'E',r:'A'},{s:'E',r:'9'},{s:'H',r:'7'}] },
  trick: { leader: 'x', plays: [{ pid: 'x', card: {s:'E',r:'K'} }] },
  tricks: [],
};
assert.deepStrictEqual(E.legalPlays(aceState.hands.p, aceState, 'p').map(E.cardId), ['EA']);
aceState.trick = { leader: 'x', plays: [{ pid: 'x', card: {s:'S',r:'K'} }] };
assert.deepStrictEqual(E.legalPlays(aceState.hands.p, aceState, 'p').map(E.cardId), ['E9','H7']);
aceState.tricks = Array(7).fill({ plays: [], winner: 'x', points: 0 });
assert.deepStrictEqual(E.legalPlays(aceState.hands.p, aceState, 'p').map(E.cardId), ['EA','E9','H7']);
const runaway = {
  contract: { type: 'ruf', suit: 'E', partner: 'p' },
  hands: { p: [{s:'E',r:'A'},{s:'E',r:'9'},{s:'E',r:'8'},{s:'S',r:'7'}] },
  trick: { leader: 'p', plays: [] },
  tricks: [],
};
assert(!E.legalPlays(runaway.hands.p, runaway, 'p').some(c => E.cardId(c) === 'E9'));
runaway.hands.p.push({s:'E',r:'7'});
assert(E.legalPlays(runaway.hands.p, runaway, 'p').some(c => E.cardId(c) === 'E9'));


// Folge-Runden starten mit wieder gebundener Ruf-Sau; Schneider-Grenzen sind offiziell.
const resetGame = state();
E.deal(resetGame);
resetGame.rufAceFree = true;
resetGame.rufRevealed = true;
E.deal(resetGame);
assert.strictEqual(resetGame.rufAceFree, false);
assert.strictEqual(resetGame.rufRevealed, false);

// Schnelltest: viele zufaellige Bot-Spiele laufen bis zum Ende durch.
for (let n = 0; n < 20; n++) {
  const game = state();
  E.deal(game);
  let guard = 0;
  while (game.status !== 'finished' && guard++ < 200) {
    const pid = E.currentTurnPid(game);
    const action = E.botAction(game, pid);
    const res = E.applyAction(game, pid, action);
    if (!res.ok) throw new Error(`Bot-Aktion ungueltig in Spiel ${n}: ${res.err} ${JSON.stringify(action)}`);
  }
  assert.strictEqual(game.status, 'finished');
  assert.strictEqual(game.tricks.length, 8);
  assert(game.result);
}

console.log('Schafkopf-Engine: alle Tests bestanden');
