import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { cardSql, factOf, factTables, fill, goneOf, lastSql, limitsOf, rangeOf, reviewCard, sayCard, stepsOf, suggest, titleOf } from './board.js';
import { toClickSql } from './boardClick.js';
import { forGrafana, toAlerts, toGrafana, toSqlFile } from './boardGrafana.js';
import { TRICKS, orderOfTrick } from './boardQuiz.js';
import { DDL } from './gymData.js';
import { openShop, tryMany } from './gymRun.js';

const db = await PGlite.create(); await openShop(db); const F = factOf(DDL, 'order_items'), ask = async (...l) => { const r = await tryMany(db, l.map(a => ({ ask: a }))); assert.ifError(r.error && `${r.error.raw} ${r.sql}`); return r.results.map(x => x.rows); }, R = rangeOf({ days: 28, today: false }, '2026-11-30');
test('무엇을 셀 수 있나: 금액은 곱해서, 개인정보와 번호는 나눠 볼 것에서 뺀다', () => {
  assert.equal(factTables(DDL)[0].table, 'order_items'); assert.equal(F.when.sql, 'j1.ordered_at'); assert.deepEqual(F.measures.slice(0, 2).map(m => m.id), ['count', 'mul:quantity*unit_price']); const d = F.dims.map(x => x.id); assert.ok(d.includes('product_id.category') && d.includes('order_id.user_id.city') && d.includes('order_id.status')); assert.ok(!d.some(x => /phone|user_id\.name|\.id$/.test(x)), d.join()); assert.equal(factOf('CREATE TABLE a (id INT PRIMARY KEY, n INT);', 'a'), null);
});
test('손으로 쓴 SQL과 답이 같다', async () => {
  const c = { fact: 'order_items', measure: 'mul:quantity*unit_price', skip: ['cancelled'] }, w = `o.ordered_at >= '${R.from}' AND o.ordered_at < '${R.to}' AND o.status <> 'cancelled'`, [num, hand, bar, handBar, line, days] = await ask(fill(cardSql(F, { ...c, kind: 'number' }), R), `SELECT SUM(quantity * unit_price) FROM order_items i JOIN orders o ON o.id = i.order_id WHERE ${w}`, fill(cardSql(F, { ...c, kind: 'bar', by: 'order_id.user_id.city', top: 2 }), R), `SELECT u.city, SUM(quantity * unit_price) v FROM order_items i JOIN orders o ON o.id = i.order_id JOIN users u ON u.id = o.user_id WHERE ${w} GROUP BY 1 ORDER BY 2 DESC, 1`, fill(cardSql(F, { ...c, kind: 'line', grain: 'day' }), R), `SELECT DISTINCT o.ordered_at::date FROM orders o JOIN order_items i ON i.order_id = o.id WHERE ${w}`);
  assert.equal(Number(num[0][0]), Number(hand[0][0])); assert.deepEqual(bar.slice(0, 2).map(r => [r[0], Number(r[1])]), handBar.slice(0, 2).map(r => [r[0], Number(r[1])])); assert.equal(bar.at(-1)[0], '그 밖'); assert.equal(bar.reduce((a, r) => a + Number(r[1]), 0), Number(hand[0][0])); assert.equal(line.length, 28); assert.ok(days.length < 28 && line.filter(r => Number(r[2]) === 0).length === 28 - days.length);
});
test('선은 셋과 그 밖, 평균은 원본에서 다시 센다', async () => {
  const f = factOf(DDL, 'reviews'), r = rangeOf({ days: 90, today: false }, '2026-11-30'), [split, avg, hand] = await ask(fill(cardSql(F, { fact: 'order_items', kind: 'line', measure: 'count', split: 'order_id.user_id.city' }), R), fill(cardSql(f, { kind: 'bar', measure: 'avg:rating', by: 'product_id.category', top: 1 }), r), `SELECT AVG(rating) FROM reviews r JOIN products p ON p.id = r.product_id WHERE created_at >= '${r.from}' AND created_at < '${r.to}' AND p.category <> (SELECT category FROM reviews r JOIN products p ON p.id = r.product_id WHERE created_at >= '${r.from}' AND created_at < '${r.to}' GROUP BY 1 ORDER BY AVG(rating) DESC, 1 LIMIT 1)`);
  assert.deepEqual([...new Set(split.map(x => x[1]))].length, 4); assert.equal(Number(avg[1][1]).toFixed(6), Number(hand[0][0]).toFixed(6));
});
test('기간', () => { assert.deepEqual(rangeOf({ days: 7, today: false }, '2026-12-27'), { to: '2026-12-27', from: '2026-12-20', past: '2026-12-13' }); assert.equal(rangeOf({ days: 7, today: true }, '2026-12-27').to, '2026-12-28'); });
test('처음 추천과 봐주기: 짚는 대로 고치면 조용해진다', () => {
  const b = suggest(DDL); assert.ok(b.cards.length >= 5); assert.deepEqual(b.cards[0].skip, ['cancelled']); for (const c of b.cards) assert.deepEqual(reviewCard(F, c, b, null).filter(t => t.level === '위험'), [], titleOf(F, c));
  for (const kind of ['number', 'line', 'bar']) for (const zero of [true, false]) for (const today of [true, false]) for (const days of [7, 30, 182]) for (const grain of ['day', 'week', 'month']) { let c = { fact: 'order_items', kind, zero, grain, measure: 'mul:quantity*unit_price', by: 'product_id.category', skip: [] }, w = { days, today }, f, n = 0; while ((f = reviewCard(F, c, w, { rows: [['a', 1, 50], ['b', 2, 50]] }).find(t => t.fix && t.level !== '제안')) && n++ < 8) { if (f.whole) w = { ...w, ...f.fix }; else c = { ...c, ...f.fix }; } assert.ok(n < 8); assert.deepEqual(reviewCard(F, c, w, { rows: [['a', 1, 50], ['b', 2, 50]] }).filter(t => t.level === '위험'), []); }
  assert.ok(reviewCard(factOf(DDL, 'reviews'), { kind: 'bar', measure: 'avg:rating', by: 'product_id.category' }, b, { rows: [['문구', 4.5, 3], ['도서', 4, 40]] }).some(t => t.what.includes('문구')));
});
test('말로 더하기', () => {
  const go = (t, table) => { const r = sayCard(DDL, t, table); return r.card ? [r.card.kind, r.card.measure, r.card.by || r.card.split || r.card.grain || '', r.days || 0, r.missed] : r.why; };
  assert.deepEqual(go('도시별 매출 막대로'), ['bar', 'mul:quantity*unit_price', 'order_id.user_id.city', 0, '']); assert.deepEqual(go('최근 14일 매출 날마다'), ['line', 'mul:quantity*unit_price', 'day', 14, '']); assert.deepEqual(go('분류별 매출 추이 그려줘'), ['line', 'mul:quantity*unit_price', 'product_id.category', 0, '']); assert.deepEqual(go('후기 별점 평균 보여줘').slice(0, 1), ['number']); assert.deepEqual(go('매출 숫자로'), ['number', 'mul:quantity*unit_price', '', 0, '']); assert.deepEqual(go('상태별 건수'), ['bar', 'count', 'order_id.status', 0, '']); assert.match(go('막대로 매출'), /무엇별로/); assert.ok(go('날씨별 매출 막대')[4]?.includes('날씨') || /무엇별로/.test(go('날씨별 매출 막대')));
});
test('Grafana 파일: 자리표가 남지 않고, 하루는 한국 자정에서 시작한다', () => {
  const g = toGrafana(DDL, suggest(DDL), '가게'); assert.ok(g.panels.length >= 6); const all = JSON.stringify(g); assert.ok(!/:'(?:from|to|past)'|undefined/.test(all)); assert.ok(all.includes('Asia/Seoul')); assert.ok(g.panels.every((p, i) => p.id === i + 1 && p.gridPos.x + p.gridPos.w <= 24)); assert.ok(forGrafana("SELECT :'from'", F, { today: false }).includes('$__timeFrom()')); assert.ok(toSqlFile(DDL, suggest(DDL), R).split(';').length > 5); assert.ok(lastSql(F).includes('MAX(j1.ordered_at)')); assert.deepEqual(goneOf(F), ['cancelled']);
});
test('속는 그래프', () => { for (const t of TRICKS) { assert.equal(t.options.length, 4); assert.deepEqual([...orderOfTrick(t)].sort(), [0, 1, 2, 3]); assert.ok(t.why.length > 30); } assert.ok(new Set(TRICKS.map(t => orderOfTrick(t).indexOf(0))).size > 2); });
test('사람의 이름은 어떤 이름의 표에서도 나눠 볼 것이 되지 않는다', () => { for (const [t, n] of [['clients', ''], ['tb_cust', '고객'], ['trainers', '강사'], ['accounts', ''], ['p1', '수강생 명단']]) { const f = factOf(`CREATE TABLE ${t} (  -- ${n}\n id INT PRIMARY KEY, name TEXT, city TEXT);\nCREATE TABLE sales (id INT PRIMARY KEY, who_id INT REFERENCES ${t}(id), amount INT, sold_at TIMESTAMP);`, 'sales'); assert.deepEqual(f.dims.map(d => d.id), ['who_id.city'], t); } });
test('다시 온 비율, 코호트, 전환: 손으로 센 것과 같다', async () => {
  const O = factOf(DDL, 'orders'), r = rangeOf({ days: 28, today: false }, '2026-12-01'), open = (t) => factOf(DDL, t), base = { fact: 'orders', skip: ['cancelled'] };
  const [again, all, cohort, funnel, rev] = await ask(fill(cardSql(O, { ...base, kind: 'number', measure: 'again' }), r), "SELECT user_id, ordered_at::text FROM orders WHERE status <> 'cancelled' AND ordered_at < '2026-12-01' ORDER BY ordered_at", fill(cardSql(O, { ...base, kind: 'cohort', grain: 'month' }), r), fill(cardSql(O, { ...base, kind: 'funnel', steps: ['orders', 'reviews'] }, null, open), r), "SELECT user_id, created_at::text FROM reviews WHERE created_at >= '2026-11-03' AND created_at < '2026-12-01'");
  const now = new Set(), before = new Set(), first = new Map(), began = new Map(), seen = new Set(); for (const [u, at] of all) { if (at >= r.from) { now.add(u); if (!began.has(u)) began.set(u, at); } else before.add(u); if (!first.has(u)) first.set(u, at.slice(0, 7)); seen.add(`${u}|${at.slice(0, 7)}`); }
  assert.equal(Number(again[0][0]).toFixed(4), ((100 * [...now].filter(u => before.has(u)).length) / now.size).toFixed(4)); assert.equal(Number(again[0][2]), now.size);
  for (const [c, k, pct, n] of cohort) { const mine = [...first].filter(([, m]) => m === c.slice(0, 7)).map(([u]) => u), [y, m] = c.split('-').map(Number), at = new Date(Date.UTC(y, m - 1 + Number(k), 1)).toISOString().slice(0, 7); assert.equal(Number(n), mine.length); assert.equal(Number(pct), Math.round((1000 * mine.filter(u => seen.has(`${u}|${at}`)).length) / mine.length) / 10); }
  assert.deepEqual(funnel.map(x => Number(x[2])), [now.size, new Set(rev.filter(([u, at]) => began.has(u) && at >= began.get(u)).map(([u]) => u)).size]); assert.deepEqual(stepsOf(DDL, O).map(x => x.table).sort(), ['order_items', 'orders', 'reviews']); assert.ok(cardSql(factOf(DDL, 'reviews'), { kind: 'funnel', steps: ['orders', 'reviews'] }, null, open).includes('LEFT JOIN') === false);
});
test('전체 조건: 걸리는 카드에는 모두 걸리고, 못 거는 카드는 말한다', async () => {
  const only = { own: 'users.city', says: '도시', value: '서울' }, c = { kind: 'number', measure: 'count' }, [a, b] = await ask(fill(cardSql(F, c, only), R), `SELECT COUNT(*) FROM order_items i JOIN orders o ON o.id = i.order_id JOIN users u ON u.id = o.user_id WHERE u.city = '서울' AND ordered_at >= '${R.from}' AND ordered_at < '${R.to}'`); assert.equal(Number(a[0][0]), Number(b[0][0]));
  assert.ok(limitsOf([F, factOf(DDL, 'reviews')])[0].n === 2); assert.match(reviewCard(factOf(DDL, 'reviews'), c, { days: 28, only: { own: 'orders.status', says: '상태', value: 'paid' } }, null)[0].what, /걸리지 않은/); assert.ok(cardSql(F, c, { own: 'users.city', value: "a'b" }).includes("'a''b'"));
});
test('목표와 경보, ClickHouse용 파일', () => {
  const b = suggest(DDL); b.cards[0] = { ...b.cards[0], goal: 1000000, alert: true }; const line = b.cards.findIndex(c => c.kind === 'line'); b.cards[line] = { ...b.cards[line], goal: 50000, alert: true, under: false }; b.only = { own: 'users.city', says: '도시', value: '서울' };
  const y = toAlerts(DDL, b, '가게'); assert.equal((y.match(/- uid: dativus-/g) || []).length, 2); assert.ok(y.includes('type: lt, params: [1000000]') && y.includes('type: gt, params: [50000]') && !/:'(?:from|to|past)'/.test(y)); assert.equal(toAlerts(DDL, suggest(DDL), 'x'), '');
  for (const db of ['postgres', 'click']) { const g = toGrafana(DDL, b, '가게', db), t = JSON.stringify(g); assert.ok(!/:'(?:from|to|past)'|__PICK__|undefined/.test(t), db); assert.equal(g.templating.list[1].name, 'pick'); assert.ok(t.includes('${pick:sqlstring}')); } assert.ok(toClickSql(cardSql(F, b.cards[0])).includes('AS f FINAL'));
});
