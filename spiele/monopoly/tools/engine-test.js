'use strict';
// Engine-Tests für Schulden, Hypothek, Gebäudeverkauf, Konkurs und Handel.
const assert = require('assert');
const Mono = require('../mono-engine.js');

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('ok  ' + name);
  } catch (err) {
    console.error('FAIL ' + name);
    console.error(err && err.stack || err);
    process.exitCode = 1;
  }
}

function fresh(names, money) {
  const players = {};
  const order = names.map((name, i) => {
    const id = 'p' + i;
    players[id] = { name, connected: true };
    return id;
  });
  const st = Mono.deal({ players, order });
  if (money) order.forEach((id, i) => { if (money[i] != null) st.money[id] = money[i]; });
  return st;
}
function act(st, pid, a) {
  const r = Mono.applyAction(st, pid, a);
  assert.strictEqual(r.ok, true, (r && r.err) || 'Aktion fehlgeschlagen: ' + JSON.stringify(a));
  return r;
}
function fail(st, pid, a) {
  const r = Mono.applyAction(st, pid, a);
  assert.strictEqual(r.ok, false);
  return r.err;
}
// Wie ChildrenNode.val(): numerische Schlüssel werden zum Array, sobald max < 2n.
function rtdbVal(obj) {
  if (obj === null) return undefined;
  if (typeof obj !== 'object') return obj;
  const src = Array.isArray(obj) ? Object.assign({}, obj) : obj;
  const out = {};
  let n = 0, max = 0, allInt = true;
  for (const k of Object.keys(src)) {
    if (!Object.prototype.hasOwnProperty.call(src, k)) continue;
    const value = rtdbVal(src[k]);
    if (value === undefined) continue;
    out[k] = value;
    n++;
    if (allInt && /^(0|[1-9]\d*)$/.test(k)) max = Math.max(max, Number(k));
    else allInt = false;
  }
  if (!n) return undefined;
  if (allInt && max < 2 * n) {
    const arr = [];
    for (const k of Object.keys(out)) arr[Number(k)] = out[k];
    return arr;
  }
  return out;
}

test('Steuerschuld: gleichmäßig verkaufen, dann Hypothek, dann weiter spielen', () => {
  const st = fresh(['Anna', 'Ben'], [40, 1500]);
  const a = 'p0';
  st.props[1] = { owner: a, houses: 2, mortgaged: false };
  st.props[3] = { owner: a, houses: 1, mortgaged: false };
  st.props[5] = { owner: a, houses: 0, mortgaged: false };
  st.pos[a] = 0;
  st.phase = 'roll';
  const seq = [0, 0.34];
  const rnd = Math.random;
  Math.random = () => seq.shift() ?? 0.2;
  try { act(st, a, { t: 'roll' }); }
  finally { Math.random = rnd; }
  assert.strictEqual(st.pos[a], 4);
  assert.ok(st.money[a] < 0);
  assert.strictEqual(st.mustRaise[a], 'bank');
  assert.ok(fail(st, a, { t: 'end' }).includes('Schulden'));
  assert.ok(fail(st, a, { t: 'mortgage', space: 1 }).includes('Gebäude'));
  assert.ok(fail(st, a, { t: 'sellhouse', space: 3 }).includes('Gleichmäßig'));
  act(st, a, { t: 'sellhouse', space: 1 });
  assert.strictEqual(st.props[1].houses, 1);
  act(st, a, { t: 'sellhouse', space: 1 });
  act(st, a, { t: 'sellhouse', space: 3 });
  assert.strictEqual(st.props[1].houses, 0);
  assert.strictEqual(st.props[3].houses, 0);
  act(st, a, { t: 'mortgage', space: 1 });
  act(st, a, { t: 'mortgage', space: 3 });
  act(st, a, { t: 'mortgage', space: 5 });
  assert.ok(st.money[a] >= 0, 'Kontostand ' + st.money[a]);
  assert.strictEqual(st.mustRaise[a], undefined);
  act(st, a, { t: 'end' });
  assert.strictEqual(st.order[st.turn], 'p1');
  assert.strictEqual(st.phase, 'roll');
});

test('Pasch und Schuld: nach dem Begleichen darf erneut gewürfelt werden', () => {
  const st = fresh(['Anna', 'Ben'], [50, 1500]);
  const a = 'p0';
  st.props[5] = { owner: a, houses: 0, mortgaged: false };
  st.pos[a] = 36; // Würfel 1+1 → Zusatzsteuer, Pasch
  const rnd = Math.random;
  const seq = [0, 0];
  Math.random = () => seq.shift() ?? 0.3;
  try { act(st, a, { t: 'roll' }); }
  finally { Math.random = rnd; }
  assert.strictEqual(st.doubles, 1);
  assert.ok(st.money[a] < 0);
  assert.notStrictEqual(st.phase, 'roll');
  act(st, a, { t: 'mortgage', space: 5 });
  assert.ok(st.money[a] >= 0);
  assert.strictEqual(st.phase, 'roll');
  assert.strictEqual(st.mustRaise[a], undefined);
});

test('Miete an Mitspieler, Konkurs übergibt nur echtes Vermögen', () => {
  const st = fresh(['Anna', 'Ben', 'Chris'], [100, 1500, 1500]);
  const a = 'p0', b = 'p1';
  st.props[1] = { owner: a, houses: 2, mortgaged: false };
  st.props[3] = { owner: a, houses: 2, mortgaged: false };
  st.props[5] = { owner: a, houses: 0, mortgaged: true };
  st.props[39] = { owner: b, houses: 5, mortgaged: false };
  st.pos[a] = 36;
  const rnd = Math.random;
  const seq = [0, 0.2]; // 1+2 = 3 → Schlossallee, Hotelmiete 2000
  Math.random = () => seq.shift() ?? 0.5;
  try { act(st, a, { t: 'roll' }); }
  finally { Math.random = rnd; }
  assert.strictEqual(st.mustRaise[a], b);
  assert.ok(st.money[a] < 0);
  const benAfterRent = st.money[b];
  act(st, a, { t: 'bankrupt' });
  assert.strictEqual(st.out[a], true);
  assert.strictEqual(st.props[1].owner, b);
  assert.strictEqual(st.props[1].houses, 0, 'Gebäude gehen nicht mit');
  assert.strictEqual(st.props[3].owner, b);
  assert.strictEqual(st.props[5].owner, b);
  assert.strictEqual(st.props[5].mortgaged, true);
  assert.strictEqual(st.props[39].owner, b);
  // Gebäude 4 × halber Hauspreis 25 = 100, plus 100 Bargeld = 200 echtes Vermögen.
  // Hotelmiete war 2000, also 1800 zurückbuchen, Zinsen auf die 200er-Hypothek = 10.
  const estate = 100 + 4 * 25;
  assert.strictEqual(st.money[b], benAfterRent - (2000 - estate) - 10);
  assert.strictEqual(st.status, 'playing');
  assert.strictEqual(st.order[st.turn], b);
  assert.ok(!st.mustRaise[a]);
});

test('Konkurs gegenüber der Bank löscht Hypotheken und beendet bei einem Übrigen', () => {
  const st = fresh(['Anna', 'Ben'], [30, 1500]);
  const a = 'p0';
  st.props[11] = { owner: a, houses: 1, mortgaged: false };
  st.props[13] = { owner: a, houses: 1, mortgaged: false };
  st.props[14] = { owner: a, houses: 0, mortgaged: true };
  st.pos[a] = 0;
  const rnd = Math.random;
  const seq = [0, 0.34];
  Math.random = () => seq.shift() ?? 0.2;
  try { act(st, a, { t: 'roll' }); }
  finally { Math.random = rnd; }
  assert.strictEqual(st.mustRaise[a], 'bank');
  act(st, a, { t: 'bankrupt' });
  assert.strictEqual(st.out[a], true);
  assert.strictEqual(st.props[11], undefined);
  assert.strictEqual(st.props[13], undefined);
  assert.strictEqual(st.props[14], undefined);
  assert.strictEqual(st.status, 'finished');
  assert.strictEqual(st.winner, 'p1');
  assert.strictEqual(st.phase, 'over');
  assert.ok(fail(st, 'p1', { t: 'roll' }).includes('nicht'));
});

test('Gefängnis: ohne 50 € keine Zwangszahlung, beim dritten Mal erst Schuld dann Zug', () => {
  const st = fresh(['Anna', 'Ben'], [10, 1500]);
  const a = 'p0';
  st.props[5] = { owner: a, houses: 0, mortgaged: false };
  st.jailed[a] = 0;
  st.pos[a] = 10;
  st.phase = 'jail';
  assert.ok(fail(st, a, { t: 'roll', mode: 'pay' }).includes('Hypothek'));
  act(st, a, { t: 'mortgage', space: 5 });
  assert.ok(st.money[a] >= 50);
  act(st, a, { t: 'roll', mode: 'pay' });
  assert.strictEqual(st.jailed[a], undefined);
  assert.strictEqual(st.phase, 'roll');
});

test('Dritter Gefängnisversuch mit leerem Konto: Hypothek, dann wird gezogen', () => {
  const st = fresh(['Anna', 'Ben'], [10, 1500]);
  const a = 'p0';
  st.props[5] = { owner: a, houses: 0, mortgaged: false };
  st.props[39] = { owner: 'p1', houses: 0, mortgaged: false };
  st.community.unshift({ text: 'Keine Auswirkung', fx: { k: 'noop' } });
  st.jailed[a] = 2;
  st.pos[a] = 10;
  st.phase = 'jail';
  const rnd = Math.random;
  const seq = [0, 0.9]; // 1 und 6, kein Pasch, Summe 7 → Index 17
  Math.random = () => seq.shift() ?? 0.2;
  try { act(st, a, { t: 'roll' }); }
  finally { Math.random = rnd; }
  assert.strictEqual(st.pos[a], 10, 'noch nicht ziehen, solange die 50 € offen sind');
  assert.strictEqual(st.mustRaise[a], 'bank');
  assert.ok(st.afterDebt && st.afterDebt.steps === 7);
  act(st, a, { t: 'mortgage', space: 5 });
  assert.strictEqual(st.jailed[a], undefined);
  assert.strictEqual(st.pos[a], 17);
  assert.ok(!st.mustRaise[a]);
});

test('Pleite im Gefängnis gegenüber der Bank', () => {
  const st = fresh(['Anna', 'Ben'], [0, 1500]);
  const a = 'p0';
  st.jailed[a] = 2;
  st.pos[a] = 10;
  st.phase = 'jail';
  st.props[6] = { owner: a, houses: 0, mortgaged: true };
  const rnd = Math.random;
  const seq = [0, 0.9];
  Math.random = () => seq.shift() ?? 0.2;
  try { act(st, a, { t: 'roll' }); }
  finally { Math.random = rnd; }
  assert.strictEqual(st.mustRaise[a], 'bank');
  act(st, a, { t: 'bankrupt' });
  assert.strictEqual(st.out[a], true);
  assert.strictEqual(st.jailed[a], undefined);
  assert.strictEqual(st.props[6], undefined);
  assert.strictEqual(st.status, 'finished');
  assert.strictEqual(st.winner, 'p1');
});

test('Ereigniskarte: Zahlung an die Bank und Reparatur nach Gebäuden', () => {
  const st = fresh(['Anna', 'Ben'], [10, 1500]);
  const a = 'p0';
  st.props[1] = { owner: a, houses: 2, mortgaged: false };
  st.props[3] = { owner: a, houses: 2, mortgaged: false };
  st.chance = [{ text: 'Strafzettel', fx: { k: 'pay', v: 15 } }, ...st.chance];
  st.pos[a] = 5;
  const rnd = Math.random;
  const seq = [0, 0];
  Math.random = () => seq.shift() ?? 0.4;
  try { act(st, a, { t: 'roll' }); }
  finally { Math.random = rnd; }
  assert.strictEqual(st.pos[a], 7);
  assert.ok(st.money[a] < 0);
  assert.strictEqual(st.mustRaise[a], 'bank');
  assert.ok(String(st.lastCard).includes('Strafzettel') || st.log.some(l => l.includes('Strafzettel')));
  act(st, a, { t: 'sellhouse', space: 1 });
  assert.ok(st.money[a] >= 0);
  assert.strictEqual(st.mustRaise[a], undefined);
});

test('Gemeinschaftskarte Reparatur und Ereignis „jedem zahlen“ staffelt die Schuld', () => {
  const st = fresh(['Anna', 'Ben', 'Chris'], [60, 1500, 1500]);
  const a = 'p0';
  st.props[1] = { owner: a, houses: 5, mortgaged: false };
  st.props[3] = { owner: a, houses: 5, mortgaged: false };
  st.community = [{ text: 'Renovieren', fx: { k: 'perBuilding', h: 40, hotel: 115 } }, ...st.community];
  st.pos[a] = 0;
  const rnd = Math.random;
  let seq = [0, 0];
  Math.random = () => seq.shift() ?? 0.3;
  try { act(st, a, { t: 'roll' }); }
  finally { Math.random = rnd; }
  assert.strictEqual(st.pos[a], 2);
  // Zwei Hotels: 2 × 115 = 230, Kontostand 60 - 230 = -170
  assert.strictEqual(st.money[a], 60 - 230);
  assert.strictEqual(st.mustRaise[a], 'bank');
  // Verkauf eines Hotels ist erlaubt, das andere Hotel ist gleich hoch.
  act(st, a, { t: 'sellhouse', space: 1 });
  assert.strictEqual(st.props[1].houses, 4);
  assert.ok(fail(st, a, { t: 'sellhouse', space: 1 }).includes('Gleichmäßig'));
});

test('Vorstand: nur der erste nicht gedeckte Mitspieler ist Gläubiger, der Rest wartet', () => {
  const st = fresh(['Anna', 'Ben', 'Chris'], [40, 0, 0]);
  const a = 'p0';
  st.props[15] = { owner: a, houses: 0, mortgaged: false };
  Mono.applyAction(st, a, { t: 'noop' });
  // direkt die Kartenwirkung über eine präparierte Karte
  st.chance = [{ text: 'Vorstand', fx: { k: 'payEach', v: 50 } }, ...st.chance];
  st.pos[a] = 5;
  st.phase = 'roll';
  st.turn = 0;
  const rnd = Math.random;
  const seq = [0, 0];
  Math.random = () => seq.shift() ?? 0.2;
  try { act(st, a, { t: 'roll' }); }
  finally { Math.random = rnd; }
  assert.strictEqual(st.money.p1, 50);
  assert.strictEqual(st.money.p2, 0, 'Chris wurde noch nicht bezahlt');
  assert.ok(st.money[a] < 0);
  assert.strictEqual(st.mustRaise[a], 'p1');
  assert.ok(st.oweQueue[a].some(x => x.to === 'p2'));
  act(st, a, { t: 'mortgage', space: 15 });
  assert.strictEqual(st.money.p2, 50);
  assert.ok((st.money[a] || 0) >= 0);
  assert.strictEqual(st.mustRaise[a], undefined);
});

test('Geburtstag: wer nicht zahlen kann, schuldet dem Geburtstagskind und kann hypothekarisch ausgleichen', () => {
  const st = fresh(['Anna', 'Ben'], [1500, 0]);
  const a = 'p0', b = 'p1';
  st.props[5] = { owner: b, houses: 0, mortgaged: false };
  st.community = [{ text: 'Geburtstag', fx: { k: 'receiveEach', v: 10 } }, ...st.community];
  st.pos[a] = 0;
  const rnd = Math.random;
  const seq = [0, 0];
  Math.random = () => seq.shift() ?? 0.4;
  try { act(st, a, { t: 'roll' }); }
  finally { Math.random = rnd; }
  assert.strictEqual(st.mustRaise[b], a);
  assert.ok(st.money[b] < 0);
  // Ben ist nicht am Zug, darf aber Geld auftreiben.
  assert.ok(fail(st, b, { t: 'roll' }));
  act(st, b, { t: 'mortgage', space: 5 });
  assert.ok(st.money[b] >= 0);
  assert.strictEqual(st.mustRaise[b], undefined);
  assert.strictEqual(st.order[st.turn], a);
});

test('Handel deckt eine Schuld', () => {
  const st = fresh(['Anna', 'Ben'], [-40, 500]);
  const a = 'p0', b = 'p1';
  st.mustRaise[a] = 'bank';
  st.props[1] = { owner: b, houses: 0, mortgaged: false };
  st.phase = 'manage';
  act(st, a, { t: 'trade', to: b, give: [], take: [], giveMoney: 0, takeMoney: 40 });
  act(st, b, { t: 'accept', tradeId: st.trade.id });
  assert.strictEqual(st.mustRaise[a], undefined);
  assert.strictEqual(st.money[a], 0);
  assert.strictEqual(st.money[b], 460);
});

function firebaseRoundtrip(value) {
  return rtdbVal(JSON.parse(JSON.stringify(value, (key, item) => {
    assert.notStrictEqual(item, undefined, 'Firebase lehnt undefined ab: ' + key);
    return item;
  })));
}

test('Firebase-Handel: reine Geld-, Karten- und einseitige Grundstücksangebote', () => {
  const a = 'p0', b = 'p1';
  for (const terms of [{ giveMoney: 10 }, { takeCard: true }, { give: [1] }]) {
    let st = fresh(['Anna', 'Ben']);
    st.props[1] = { owner: a, houses: 0, mortgaged: true };
    st.jailCards[b] = 1;
    act(st, a, firebaseRoundtrip({ t: 'trade', to: b, give: [], take: [], ...terms }));
    st = firebaseRoundtrip(st);
    assert.strictEqual(st.trade.take, undefined);
    if (!terms.give) assert.strictEqual(st.trade.give, undefined);
    act(st, b, { t: 'accept', tradeId: st.trade.id });
    assert.strictEqual(st.trade, null);
    assert.strictEqual(firebaseRoundtrip(st).fx.f1.k, 'trade');
    assert.strictEqual(st.money[b], terms.giveMoney ? 1510 : 1500);
    assert.strictEqual(st.jailCards[a], terms.takeCard ? 1 : 0);
    assert.strictEqual(st.props[1].owner, terms.give ? b : a);
    assert.strictEqual(st.props[1].mortgaged, true);
  }
});

test('Nur beteiligte Spieler können genau das aktuelle Angebot abschließen', () => {
  const a = 'p0', b = 'p1', c = 'p2';
  const st = fresh(['Anna', 'Ben', 'Clara']);
  st.phase = 'manage';
  const offer = { t: 'trade', to: b, giveMoney: 30 };
  act(st, a, offer);
  const first = st.trade.id;
  fail(st, a, offer);
  fail(st, c, { t: 'decline', tradeId: first });
  fail(st, a, { t: 'end' });
  fail(st, a, { t: 'accept', tradeId: first });
  fail(st, b, { t: 'cancel', tradeId: first });
  act(st, b, { t: 'decline', tradeId: first });
  act(st, a, offer);
  const second = st.trade.id;
  assert.notStrictEqual(first, second);
  for (const t of ['accept', 'decline', 'cancel']) fail(st, t === 'cancel' ? a : b, { t, tradeId: first });
  assert.strictEqual(st.trade.id, second);
  act(st, a, { t: 'cancel', tradeId: second });
  assert.strictEqual(st.money[b], 1500);
  act(st, a, { t: 'end' });
  act(st, b, { t: 'trade', to: a, giveMoney: 20 });
  act(st, a, { t: 'accept', tradeId: st.trade.id });
  assert.strictEqual(st.money[a], 1520);
});

test('Ungültige Angebote ändern nichts; veraltete Vermögenswerte beenden das Angebot', () => {
  const a = 'p0', b = 'p1';
  for (const disableAsset of [
    st => { st.money[b] = 10; },
    st => { delete st.props[1]; },
    st => { st.props[1].owner = b; },
    st => { st.jailCards[a] = 0; },
    st => { st.props[3].houses = 1; },
  ]) {
    const st = fresh(['Anna', 'Ben']);
    st.props[1] = { owner: a, houses: 0, mortgaged: false };
    st.props[3] = { owner: a, houses: 0, mortgaged: false };
    st.jailCards[a] = 1;
    for (const terms of [{}, { give: 1, takeMoney: 20 }, { give: [1, 1] }, { give: ['1'] }, { give: [4] },
      { giveMoney: -1 }, { giveMoney: 1.5 }, { giveMoney: Infinity }, { giveMoney: 1501 }, { giveCard: 'ja' }, { takeCard: true }]) {
      fail(st, a, { t: 'trade', to: b, ...terms });
      assert.strictEqual(st.trade, null);
    }
    act(st, a, { t: 'trade', to: b, give: [1], takeMoney: 20, giveCard: true });
    disableAsset(st);
    const assets = () => [st.money, st.props, st.jailCards, st.fx];
    const before = structuredClone(assets());
    assert.ok(act(st, b, { t: 'accept', tradeId: st.trade.id }).notice);
    assert.strictEqual(st.trade, null);
    assert.deepStrictEqual(assets(), before);
    if (st.props[3].houses) fail(st, a, { t: 'trade', to: b, give: [1] });
  }
});

test('Handel mit ausgeschiedenem oder getrenntem Spieler blockiert den Zug nicht', () => {
  const a = 'p0', b = 'p1';
  for (const unavailable of [st => { st.out[b] = true; }, st => { st.players[b].connected = false; }, st => { delete st.players[b]; }]) {
    const st = fresh(['Anna', 'Ben', 'Clara']);
    st.phase = 'manage';
    act(st, a, { t: 'trade', to: b, giveMoney: 25 });
    unavailable(st);
    act(st, a, { t: 'end' });
    assert.strictEqual(st.trade, null);
    assert.strictEqual(st.money[a], 1500);
  }
});

test('Handel außerhalb des eigenen Zugs lässt den ursprünglichen Gläubiger bestehen', () => {
  const a = 'p0', b = 'p1', c = 'p2';
  const st = fresh(['Anna', 'Ben', 'Clara'], [500, -100, 1500]);
  st.mustRaise[b] = c;
  act(st, b, { t: 'trade', to: a, takeMoney: 20 });
  act(st, a, { t: 'accept', tradeId: st.trade.id });
  assert.strictEqual(st.money[b], -80);
  assert.strictEqual(st.mustRaise[b], c);
  assert.strictEqual(st.order[st.turn], a);
});

test('1.000 reproduzierbare Handelsfälle mit Firebase-Roundtrip', () => {
  let seed = 0x4d4f4e4f;
  const pick = n => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32 * n | 0;
  const a = 'p0', b = 'p1';
  for (let i = 0; i < 1000; i++) {
    let st = fresh(['Anna', 'Ben'], [pick(301) - 150, pick(301) - 150]);
    for (const pid of [a, b]) st.jailCards[pid] = pick(3);
    st.props[1] = { owner: a, houses: 0, mortgaged: !!pick(2) };
    st.props[5] = { owner: b, houses: 0, mortgaged: !!pick(2) };
    st.props[3] = { owner: a, houses: pick(4) === 0 ? 1 : 0, mortgaged: false };
    const snapshot = () => [st.money, st.props, st.jailCards];
    st = firebaseRoundtrip(st);
    const before = structuredClone(snapshot());
    const give = pick(2) ? [1] : [], take = pick(2) ? [5] : [];
    const giveMoney = pick(2) ? pick(Math.max(0, st.money[a]) + 1) : 0;
    const takeMoney = pick(2) ? pick(Math.max(0, st.money[b]) + 1) : 0;
    const giveCard = !!(st.jailCards[a] && pick(2)), takeCard = !!(st.jailCards[b] && pick(2));
    const valid = !(give.length && st.props[3].houses) &&
      !!(give.length || take.length || giveMoney || takeMoney || giveCard || takeCard);
    const offer = firebaseRoundtrip({ t: 'trade', to: b, give, take, giveMoney, takeMoney, giveCard, takeCard });
    assert.strictEqual(Mono.applyAction(st, a, offer).ok, valid, 'Angebot ' + i);
    if (!valid) {
      assert.deepStrictEqual(snapshot(), before);
      continue;
    }
    st = firebaseRoundtrip(st);
    const t = ['accept', 'decline', 'cancel'][pick(3)];
    act(st, t === 'cancel' ? a : b, { t, tradeId: st.trade.id });
    assert.strictEqual(st.trade, null);
    if (t === 'accept') {
      assert.strictEqual(st.money[a], before[0][a] - giveMoney + takeMoney);
      assert.strictEqual(st.money[b], before[0][b] + giveMoney - takeMoney);
      assert.strictEqual(st.jailCards[a], before[2][a] - Number(giveCard) + Number(takeCard));
      assert.strictEqual(st.jailCards[b], before[2][b] + Number(giveCard) - Number(takeCard));
      assert.strictEqual(st.props[1].owner, give.length ? b : a);
      assert.strictEqual(st.props[5].owner, take.length ? a : b);
    } else assert.deepStrictEqual(snapshot(), before);
    firebaseRoundtrip(st);
  }
});

test('Firebase-Array mit Lücken wird geheilt und bleibt danach ein Objekt', () => {
  const st = fresh(['Anna', 'Ben'], [-80, 1500]);
  const a = 'p0';
  st.mustRaise[a] = 'bank';
  const sparse = [];
  sparse[1] = { owner: a, houses: 2, mortgaged: false };
  sparse[3] = { owner: a, houses: 1, mortgaged: false };
  st.props = sparse;
  assert.ok(fail(st, a, { t: 'sellhouse', space: 3 }).includes('Gleichmäßig'));
  assert.doesNotThrow(() => act(st, a, { t: 'sellhouse', space: 1 }));
  assert.strictEqual(st.props[1].houses, 1);
  act(st, a, { t: 'sellhouse', space: 1 });
  act(st, a, { t: 'sellhouse', space: 3 });
  act(st, a, { t: 'mortgage', space: 1 });
  assert.ok(st.money[a] >= 0 || st.props[1].mortgaged);
  const round = rtdbVal(st.props);
  assert.ok(!Array.isArray(round), 'props darf nach dem Normalisieren kein Array mehr sein');
  assert.strictEqual(round[1].owner, a);
  assert.strictEqual(round.k, 1);
});

test('Fehlendes Nachbargrundstück wirft beim Verkauf nicht', () => {
  const st = fresh(['Anna', 'Ben'], [-20, 1500]);
  const a = 'p0';
  st.mustRaise[a] = 'bank';
  st.money[a] = -200;
  st.props = { 1: { owner: a, houses: 2, mortgaged: false } };
  assert.doesNotThrow(() => act(st, a, { t: 'sellhouse', space: 1 }));
  assert.strictEqual(st.props[1].houses, 1);
  act(st, a, { t: 'bankrupt' });
  assert.strictEqual(st.out[a], true);
  assert.strictEqual(st.status, 'finished');
});

test('Konkurs ist kein Selbstläufer, solange noch kein Fehlbetrag da ist', () => {
  const st = fresh(['Anna', 'Ben']);
  assert.ok(fail(st, 'p0', { t: 'bankrupt' }));
});

test('Kauf bleibt möglich, nachdem per Hypothek Geld aufgetrieben wurde', () => {
  const st = fresh(['Anna', 'Ben'], [50, 1500]);
  const a = 'p0';
  st.props[5] = { owner: a, houses: 0, mortgaged: false };
  st.pos[a] = 0;
  const rnd = Math.random;
  const seq = [0, 0]; // 2 → Gemeinschaftsfeld, dann ersetzen wir die Karte nicht; lieber direkt Phase buy
  Math.random = rnd;
  st.phase = 'buy';
  st.pending = { kind: 'buy', space: 1 };
  st.pos[a] = 1;
  assert.ok(fail(st, a, { t: 'buy' }).includes('Nicht genug'));
  act(st, a, { t: 'mortgage', space: 5 });
  assert.ok(st.money[a] >= 60);
  act(st, a, { t: 'buy' });
  assert.strictEqual(st.props[1].owner, a);
  assert.strictEqual(st.pending, null);
});

test('Auktionszuschlag erzeugt Kauf-FX für die automatische Besitzrechtskarte', () => {
  const st = fresh(['Anna', 'Ben']);
  st.phase = 'buy';
  st.pending = { kind: 'buy', space: 1 };
  act(st, 'p0', { t: 'auction' });
  act(st, 'p0', { t: 'pass' });
  act(st, 'p1', { t: 'bid', amount: 10 });
  assert.strictEqual(st.props[1].owner, 'p1');
  assert.strictEqual(st.money['p1'], 1490);
  assert.deepStrictEqual(st.fx['f' + st.fxSeq], { k: 'buy', pid: 'p1', space: 1, v: 10 });
});

if (!process.exitCode) console.log('\n' + passed + ' tests passed');
else console.error('\nfailed');
