import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { DDL } from './gymData.js';
import { openShop, tryMany } from './gymRun.js';
import { propose, tablesOf } from './quality.js';
import { INCIDENTS, incidentsFor, labSetup, labSteps, lastDays, tellWhere, whereSql } from './qualityLab.js';
import { withDay } from './quality.js';

const db = new PGlite(); await openShop(db);
const DAY = '2026-12-25', setup = labSetup(DDL, 'orders'), checks = propose(DDL, 'orders'), run = async (steps) => { const r = await tryMany(db, steps); assert.equal(r.error, undefined, `${r.error?.raw}\n${r.sql}`); return r.results; };
const fails = async (incident) => (await run(labSteps(setup, incident, checks, [DAY], DAY))).map((r, i) => [checks[i].id, r.rows[0]]).filter(([, r]) => r[1] !== true).map(([id]) => id);
test('날짜가 있는 표만, 기록이 쌓이는 표부터', () => { assert.deepEqual(tablesOf(DDL).map(t => t.table).slice(0, 2).sort(), ['orders', 'reviews']); assert.ok(checks.length >= 7); assert.ok(checks.every(c => c.why && c.sql.includes(':'))); });
test('멀쩡한 2주에는 울리지 않는다', async () => { const days = lastDays(DAY, 14), r = await run(labSteps(setup, null, checks, days, DAY)); assert.deepEqual(r.map((x, i) => [days[Math.floor(i / checks.length)], checks[i % checks.length].id, ...x.rows[0]]).filter(x => x[3] !== true), []); });
const WANT = { missing: 'fresh', half: 'volume', twice: 'unique:id', newvalue: 'values:status', segment: 'share:status', shift: 'future', gap: 'gap', renamed: 'schema' };
for (const i of incidentsFor(DDL, 'orders')) test(`사고: ${i.title}`, async () => { const f = await fails(i); assert.ok(f.includes(WANT[i.id]), `${i.id}: ${f}`); });
test('원인 찾기는 끊긴 쪽을 맨 위에', async () => {
  const seg = incidentsFor(DDL, 'orders').find(i => i.id === 'segment'), q = withDay(whereSql(DDL, 'orders'), DAY), [r, calm, half] = [await run([...labSteps(setup, seg, [], [], DAY), { ask: q }]), await run([...labSteps(setup, null, [], [], DAY), { ask: q }]), await run([...labSteps(setup, incidentsFor(DDL, 'orders').find(i => i.id === 'half'), [], [], DAY), { ask: q }])].map(x => x[0].rows);
  assert.deepEqual(r[0].slice(0, 2), ['status', 'paid']); assert.match(tellWhere(r), /paid/); assert.match(tellWhere(calm), /다른 곳이 없어요|몰려 있지 않고/); assert.equal(half[0][0], '시간대');
});
test('사고마다 까닭과 첫 할 일', () => { assert.equal(new Set(INCIDENTS.map(i => i.id)).size, 11); assert.ok(INCIDENTS.every(i => i.cause.length > 15 && i.first.length > 15)); });
const odd = await PGlite.create(), SALES = 'CREATE TABLE sales (id BIGINT PRIMARY KEY, amount INT NOT NULL, sold_at TIMESTAMP NOT NULL);', ringing = async (where, days, more = '') => {
  await odd.exec(`DROP TABLE IF EXISTS sales; ${SALES} SELECT setseed(0.3); INSERT INTO sales SELECT ROW_NUMBER() OVER (), 1000 + (random() * 9000)::int, g + random() * INTERVAL '23 hours' FROM GENERATE_SERIES('${DAY}'::date - 120, '${DAY}'::date, INTERVAL '1 day') g, GENERATE_SERIES(1, 200) k WHERE ${where}; ${more}`);
  const out = []; for (const d of days) for (const c of propose(SALES, 'sales')) { const r = (await odd.query(withDay(c.sql, d, '2026-12-26 06:00'))).rows[0]; if (r.ok !== true) out.push(`${d.slice(5)} ${c.id}`); } return out;
};
test('주말에 쉬는 표, 월요일에만 채우는 표, 한 달에 한 번 채우는 표는 헛울리지 않는다', async () => { for (const w of ['EXTRACT(DOW FROM g) BETWEEN 1 AND 5', 'EXTRACT(DOW FROM g) = 1', 'EXTRACT(DAY FROM g) = 1', "EXTRACT(DOW FROM g) BETWEEN 1 AND 5 OR g = '2026-12-19'"]) assert.deepEqual(await ringing(w, lastDays(DAY, 21)), [], w); });
test('그런 표도 빠질 날이 아닌데 빠지면 울린다', async () => {
  assert.ok((await ringing("EXTRACT(DOW FROM g) BETWEEN 1 AND 5 AND g <> '2026-12-23'", ['2026-12-23'])).includes('12-23 fresh')); assert.ok((await ringing("EXTRACT(DOW FROM g) = 1 AND (g <> '2026-12-21' OR k < 30)", ['2026-12-21'])).includes('12-21 volume')); assert.ok((await ringing("EXTRACT(DAY FROM g) = 1 AND g <> '2026-12-01'", ['2026-12-05'])).includes('12-05 fresh'));
});
test('표의 모양: 칸이 사라지거나 숫자가 글자로 바뀌면 울리고, 새 칸은 말만 한다', async () => {
  const c = propose(SALES, 'sales').find(x => x.id === 'schema'), go = async (more) => { await ringing('true', [], more); return (await odd.query(c.sql)).rows[0]; };
  assert.equal((await go('')).ok, true); const plus = await go('ALTER TABLE sales ADD COLUMN memo TEXT'); assert.equal(plus.ok, true); assert.match(plus.said, /새로 생긴 칸: memo/);
  assert.match((await go('ALTER TABLE sales DROP COLUMN amount')).said, /사라진 칸: amount/); const t = await go('ALTER TABLE sales ALTER COLUMN amount TYPE TEXT'); assert.equal(t.ok, false); assert.match(t.said, /바뀐 칸: amount/); assert.equal((await go('DROP TABLE sales')).ok, false);
});
test('민감도: 넓히면 조용해진다', async () => {
  await ringing("g <> '2026-12-23' OR k < 135", []); const on = async (b) => (await odd.query(withDay(propose(SALES, 'sales', '', { volume: b }).find(c => c.id === 'volume').sql, '2026-12-23'))).rows[0].ok; assert.deepEqual([await on('narrow'), await on('normal'), await on('wide'), await on('이상한 값')], [false, false, true, false]);
});
test('틀린 줄 보기: 검사가 센 만큼 나온다', async () => { for (const [i, id] of [['twice', 'unique:id'], ['newvalue', 'values:status'], ['shift', 'future']]) { const c = checks.find(x => x.id === id), [a, b] = await run([...labSteps(setup, incidentsFor(DDL, 'orders').find(x => x.id === i), [c, { sql: c.rows }], [DAY], DAY, true)]); assert.equal(a.rows[0][1], false); assert.ok(b.count > 0, id); } });
test('원인 찾기: 통째로 빠지거나 두 번 들어온 것을 원래 큰 쪽 탓으로 돌리지 않는다', async () => { for (const id of ['missing', 'twice']) { const [r] = await run([...labSteps(setup, incidentsFor(DDL, 'orders').find(i => i.id === id), [], [], DAY), { ask: withDay(whereSql(DDL, 'orders'), DAY) }]); assert.match(tellWhere(r.rows), /두루 바뀌었어요/, id); } });
