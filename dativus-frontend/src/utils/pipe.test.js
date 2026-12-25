import test from 'node:test';
import assert from 'node:assert/strict';
import * as P from './pipe.js';
import { toDbt } from './pipeDbt.js';
import { py, slugOf, toCode } from './pipeCode.js';

const D = P.sample('2026-12-01'), errors = (doc, id) => P.shape(doc).at[id].errors, code = (doc, n = 0) => toCode('t', doc).files[n].text;

test('예시는 바로 된다', () => {
  const s = P.shape(D);
  assert.ok(D.nodes.every(n => s.at[n.id].ready));
  assert.deepEqual(s.at.n3.cols, [{ name: 'order_date', kind: 'date' }, { name: 'sales', kind: 'num' }, { name: 'orders', kind: 'int' }]);
  const c = toCode('날짜별 매출', D);
  assert.deepEqual([c.left, c.files.map(f => f.name)], [0, ['daily_sales.py', 'daily_sales_dag.py', 'daily_sales_tables.sql']]);
  assert.match(c.files[1].text, /from daily_sales import run/);
  assert.match(c.files[2].text, /order_date DATE NOT NULL/);
  assert.match(c.files[0].text.split('\n')[c.lines.n2[0] - 1], /^def filter_2\(df\):/);
});
test('앞에서 칸을 없애면 뒤의 상자가 알아챈다', () => {
  const doc = P.setConf(D, 'n1', { columns: D.nodes[0].conf.columns.filter(c => c.name !== 'total') });
  assert.deepEqual(errors(doc, 'n3'), ['total 칸이 앞 단계에 없어요']);
  assert.equal(toCode('t', doc).left, 2);                                      // 그 상자와 뒤의 저장은 코드에서 빠진다
  assert.equal(code(doc).includes('INSERT'), false);
});
test('값과 이름을 살핀다', () => {
  assert.match(errors(P.setConf(D, 'n2', { rules: [{ col: 'total', op: '>', value: '만원' }] }), 'n2')[0], /숫자가 아니에요/);
  assert.match(errors(P.setConf(D, 'n2', { rules: [{ col: 'ordered_at', op: '>', value: '2026-02-30' }] }), 'n2')[0], /날짜가 아니에요/);
  for (const bad of ['a"b', 'a;b', "a'b", 'a:b', '', 'a.b.c', 'x)--']) assert.ok(errors(P.setConf(D, 'n4', { table: bad }), 'n4').length, bad);
  for (const bad of ['../x.csv', '/etc/passwd', 'a/../../b.csv', 'a.csv"']) assert.ok(errors({ ...D, nodes: [{ ...D.nodes[0], kind: 'csv', conf: { path: bad, columns: [{ name: 'a', kind: 'int' }] } }], edges: [] }, 'n1').length, bad);
  assert.deepEqual(errors(P.setConf(D, 'n1', { table: 'shop.orders' }), 'n1'), []);
});
test('적은 값은 코드가 되지 못한다', () => {
  const evil = '"); import os; os.system("x\n\\', doc = P.setNode(P.setConf(D, 'n2', { rules: [{ col: 'status', op: '=', value: evil }] }), 'n2', { name: '"""\nimport os' }), text = code(doc);
  assert.ok(text.includes(py(evil)));
  assert.equal(text.split('\n').filter(l => /^\s*import os$/.test(l)).length, 1);
  assert.equal((text.match(/"""/g) || []).length % 2, 0);
});
test('잇기와 끊기', () => {
  assert.match(P.link(D, 'n3', 'n2', 'in').why, /돌고 돌아요/);
  assert.match(P.link(D, 'n4', 'n2', 'in').why, /저장 뒤/);
  assert.match(P.link(D, 'n2', 'n1', 'in').why, /맨 앞/);
  const out = P.dropNode(D, 'n2');
  assert.deepEqual(out.edges.at(-1), { from: 'n1', to: 'n3', port: 'in' });         // 가운데를 지우면 앞뒤가 이어진다
  const join = P.addNode(P.addNode(D, 'table', { x: 0, y: 0 }).doc, 'join', { x: 0, y: 0 }, 'n1');
  assert.deepEqual(P.shape(join.doc).at[join.id].errors, ['아래쪽(오른쪽 표) 점에 앞 상자를 이어 주세요']);
  assert.equal(P.link(join.doc, 'n5', join.id, '').doc.edges.at(-1).port, 'right');
});
test('합칠 때 이름이 겹치면 표시를 붙인다', () => {
  const L = [{ name: 'id', kind: 'int' }, { name: 'name', kind: 'text' }], R = [{ name: 'uid', kind: 'int' }, { name: 'name', kind: 'text' }];
  assert.deepEqual(P.joinNames(L, R, { rightKey: 'uid' }), [{ name: 'name', as: 'right_name', kind: 'text' }]);
});
test('원본 표에는 저장할 수 없다', () => {
  for (const table of ['orders', 'Orders', 'public.orders']) { const d = P.setConf(D, 'n4', { table, mode: 'all' }); assert.match(errors(d, 'n4')[0], /원본/); assert.equal(code(d).includes('DELETE'), false); }
});
test('한 표에 두 번 저장하면 알린다', () => {
  const two = P.addNode(D, 'save', { x: 0, y: 0 }, 'n3'), doc = P.setConf(two.doc, two.id, { table: 'Daily_Sales', mode: 'all' });
  assert.match(errors(doc, two.id)[0], /또 있어요/);
});
test('예약', () => {
  const at = (schedule) => code({ ...D, schedule }, 1);
  assert.match(at({ every: 'day', at: '07:05', start: '2026-12-01' }), /schedule="5 7 \* \* \*"/);
  assert.match(at({ every: 'week', at: '07:05', start: '2026-12-01' }), /"5 7 \* \* 1"[\s\S]*range\(7, 0, -1\)/);
  assert.match(at({ every: 'none' }), /schedule=None,/);
});
test('파일 이름', () => {
  assert.equal(slugOf('Daily Sales!', D), 'daily_sales');
  assert.equal(slugOf('매일 7시 Sales', D), 'daily_sales');
  assert.equal(slugOf('매출', P.blank('2026-01-01')), 'my_pipeline');
  assert.equal(slugOf('2026 report', D), 'p_2026_report');
  assert.equal(slugOf('import', D), 'p_import');
});
test('가운데에 끼우고 늘어놓기', () => {
  const r = P.addNode(D, 'dedupe', { x: 0, y: 0 }, 'n2');
  assert.deepEqual(r.doc.edges.map(e => `${e.from}>${e.to}`).sort(), ['n1>n2', 'n2>n5', 'n3>n4', 'n5>n3']);
  const a = P.arrange(P.moveNodes(r.doc, { n1: { x: 900, y: 900 } })), x = Object.fromEntries(a.nodes.map(n => [n.id, n.x]));
  assert.deepEqual([x.n1, x.n2, x.n5, x.n3, x.n4], [0, 310, 620, 930, 1240]);
  const j = P.addNode(P.addNode(D, 'table', { x: 0, y: 0 }).doc, 'join', { x: 0, y: 0 }, 'n3'), wide = P.arrange(P.link(j.doc, 'n5', j.id, 'right').doc);
  const spots = wide.nodes.map(n => `${n.x},${n.y}`);
  assert.equal(new Set(spots).size, spots.length);
  assert.equal(wide.nodes.find(n => n.id === 'n5').x, 620);                       // 합치기 바로 앞
});
test('하루치만 읽고 표를 통째로 비우면 위험', () => {
  assert.equal(P.wipesPast(P.setConf(D, 'n4', { mode: 'all' }), 'n4'), true);
  assert.equal(P.wipesPast(D, 'n4'), false);
  assert.equal(P.wipesPast(P.setConf(P.setConf(D, 'n4', { mode: 'all' }), 'n1', { day: '' }), 'n4'), false);
});
test('인터넷에서 읽기: 열쇠는 코드에 남지 않는다', () => {
  const a = P.addNode(P.blank('2026-12-01'), 'api', { x: 0, y: 0 }), of = (conf) => P.setConf(a.doc, a.id, { columns: [{ name: '기온', kind: 'num', from: 'main.temp' }], ...conf }), bad = (conf) => errors(of(conf), a.id);
  assert.deepEqual(bad({ url: 'https://x.kr/a?d={day8}&page={page}', path: 'response.body.items' }), []);
  assert.match(bad({ url: 'https://x.kr/a?serviceKey=abcdef123456' })[0], /열쇠/);
  for (const url of ['ftp://x', 'https://x.kr/{secret}', 'https://x.kr/"+os.environ', 'x']) assert.ok(bad({ url }).length, url);
  assert.ok(bad({ url: 'https://x.kr', path: 'a"]b' }).length);
  const text = code(of({ url: 'https://x.kr/a', auth: 'header', authName: 'Authorization' }));
  assert.match(text, /"Bearer " \+ os\.environ\["API_KEY"\]/);
  assert.match(text, /API_KEY=받은 열쇠/);
  assert.equal(P.wipesPast(P.setConf(P.addNode(of({ url: 'https://x.kr/{day}' }), 'save', { x: 0, y: 0 }, a.id).doc, 'n2', { table: 't', mode: 'all' }), 'n2'), true);
});
test('dbt: 값이 dbt 문법이 되지 못하고, 밖에서 가져오는 것은 못 한다고 말한다', () => {
  const evil = P.setConf(D, 'n2', { rules: [{ col: 'status', op: '=', value: "{{ env_var('DB_PASSWORD') }}' or 1=1 --" }] }), made = toDbt('x', evil);
  assert.match(made.main, /\{% raw %\}'\{\{ env_var\(''DB_PASSWORD''\) \}\}'' or 1=1 --'\{% endraw %\}/);
  assert.deepEqual(made.files.map(f => f.name), ['models/daily_sales.sql', 'models/sources.yml', 'dbt_project.yml', 'profiles.yml']);
  const csv = { ...D, nodes: D.nodes.map(n => (n.id === 'n1' ? { ...n, kind: 'csv', conf: { ...n.conf, path: 'a.csv' } } : n)) };
  assert.equal(toDbt('x', csv).files.length, 0);
});
test('빈 그림도 코드가 된다', () => { assert.match(code(P.blank('2026-01-01')), /return \{\}/); });
