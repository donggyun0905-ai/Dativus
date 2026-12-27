// 하나로 잇기: 한 ERD에서 나온 것들(파이프라인, 검사, 대시보드, 받는 코드)을 함께 본다 (순수 함수, 모델 없음)
// 깨지는 곳은 짐작하지 않는다. ERD를 진짜로 바꿔 보고, 도구마다 앞뒤의 결과를 견준다.
import { factOf, limitOf, titleOf } from './board.js';
import { clickOwn } from './bigCode.js';
import { bare, findColumn, findTable, onlyCode, same } from './ddlRead.js';
import { dropColumn, dropTable, renameColumn, renameTable, setType, tuckLate } from './ddlEdit.js';
import { forGym, keysOf, readForGym } from './gymErd.js';
import { design, factsOf, typeIn } from './mart.js';
import { MAX_NODES, kindOf, setConf, shape, wedge } from './pipe.js';
import { tablesOf } from './quality.js';
import { against, bothOf, checksOf, usedIn, withTable } from './qualityPlan.js';
import { ownOf } from './streamOwn.js';

const plain = (t) => String(t || '').toLowerCase().replace(/^public\./, ''), minutes = (s) => { const [h, m] = String(s || '06:00').split(':').map(Number); return h * 60 + m; };
const uniq = (l) => [...new Set(l)], has = (l, n) => l.some(x => same(x, n));
/** c: {kind: rename|drop|type|renameTable|dropTable, table, column, to} */
export const isMove = (c) => c.kind === 'rename' || c.kind === 'renameTable';
export function applyChange(sql, c) {
  const s = tuckLate(sql);
  return { rename: () => renameColumn(s, c.table, c.column, c.to), drop: () => dropColumn(s, c.table, c.column), type: () => setType(s, c.table, c.column, c.to), renameTable: () => renameTable(s, c.table, c.to), dropTable: () => dropTable(s, c.table) }[c.kind]().sql;
}
const tableTo = (c, t) => (c.kind === 'renameTable' && same(t, c.table) ? c.to : t), columnTo = (c, t, n) => (c.kind === 'rename' && same(t, c.table) && same(n, c.column) ? c.to : n);

// ── 대시보드 ─────────────────────────────────────────────────
/** 카드가 이 ERD에서 제대로 세어지나 → 어긋난 것들 */
function cardFaults(ddl, card, only) {
  const f = factOf(ddl, card.fact), out = []; if (!f) return ['gone'];
  const dim = (id) => f.dims.some(d => d.id === id);
  if (['number', 'line', 'bar'].includes(card.kind) && !f.measures.some(m => m.id === (card.measure || 'count'))) out.push('measure');
  if (card.kind === 'bar' && !dim(card.by)) out.push('by');
  if (card.kind === 'line' && card.split && !dim(card.split)) out.push('split');
  if (card.skip?.length && !f.dims.some(d => d.state)) out.push('skip');
  if (['cohort', 'funnel'].includes(card.kind) && !f.who) out.push('who');
  if (card.kind === 'funnel' && (card.steps || []).some(t => !factOf(ddl, t))) out.push('steps');
  if (only?.value && !limitOf(f, only)) out.push('only');
  return out;
}
const CARD = { gone: ['위험', '표를 찾지 못해 비어요'], measure: ['위험', '다른 숫자를 보여 줘요. 고른 숫자가 없어지면 첫 번째 숫자로 바뀌는데, 제목은 그대로일 수 있어요'], by: ['위험', '막대를 나눌 칸이 없어 그리지 못해요'], split: ['주의', '나눠 그리던 선이 하나로 합쳐져요'], skip: ['위험', '취소를 빼던 조건이 풀려 숫자가 커져요'], who: ['위험', '사람을 셀 수 없어 그리지 못해요'], steps: ['위험', '단계 하나가 빠져요'], only: ['위험', '전체 조건이 풀려 모든 자료를 세요'], when: ['위험', '다른 날짜 칸으로 세요. 날짜마다 숫자가 달라져요'] };
/** 외래 키를 따라가는 이름(order_id.user_id.city)에서 바뀐 칸만 고친다 */
function movePath(doc, table, path, c) {
  let at = findTable(doc, table); const out = [];
  for (const part of path.split('.')) { if (!at) return path; out.push(part ? columnTo(c, at.name, part) : part); at = keysOf(doc, at).find(k => k.cols.length === 1 && k.cols[0].name === part)?.to; }
  return out.join('.');
}
export function moveBoard(ddl, board, c) {
  const doc = readForGym(ddl), own = (t, n) => columnTo(c, t, n);
  const measure = (t, id) => { const i = id.indexOf(':'), kind = id.slice(0, i), rest = id.slice(i + 1); return i < 0 ? id : kind === 'mul' ? `mul:${rest.split('*').map(n => own(t, n)).join('*')}` : kind === 'who' ? `who:${movePath(doc, t, rest, c)}` : `${kind}:${own(t, rest)}`; };
  const cards = board.cards.map(k => ({ ...k, fact: tableTo(c, k.fact), measure: measure(k.fact, k.measure || 'count'), ...(k.by ? { by: movePath(doc, k.fact, k.by, c) } : {}), ...(k.split ? { split: movePath(doc, k.fact, k.split, c) } : {}), ...(k.steps ? { steps: k.steps.map(t => tableTo(c, t)) } : {}) }));
  const [t, ...n] = (board.only?.own || '').split('.'), col = n.join('.');
  return { ...board, cards, ...(board.only ? { only: { ...board.only, own: `${tableTo(c, t)}.${own(t, col)}` } } : {}) };
}
/** board가 before에서는 멀쩡했는데 after(그 board나 옮긴 next)에서 어긋난 것 */
function boardBroken(before, after, board, next, c) {
  return board.cards.flatMap((k, i) => {
    const n = next.cards[i], was = cardFaults(before, k, board.only), now = cardFaults(after, n, next.only).filter(x => !was.includes(x)), a = factOf(before, k.fact), b = factOf(after, n.fact);
    if (a && b && !same(columnTo(c, findOwner(before, a), a.when.says), b.when.says)) now.push('when');
    return now.map(x => ({ card: k.title || (a ? titleOf(a, k) : k.fact), level: CARD[x][0], what: CARD[x][1] }));
  });
}
/** 날짜 칸이 있는 표 (이어진 표의 날짜로 세기도 한다) */
function findOwner(ddl, f) { if (f.when.a === 'f') return f.table; const doc = readForGym(ddl), t = findTable(doc, f.table); return keysOf(doc, t).find(k => k.cols[0]?.name === f.when.need)?.to.name || f.table; }

// ── 데이터 지킴이 ────────────────────────────────────────────
const usedTables = (ddl, plan) => { const all = tablesOf(ddl); return all.filter(t => usedIn(plan, t.table, all)).map(t => t.table); };
const says = (sql, name) => { const n = name.toLowerCase(); return onlyCode(sql).toLowerCase().split(/[^\p{L}\p{N}_$]+/u).includes(n); };
export function movePlan(before, after, plan, c) {
  const tables = {};
  for (const [t, e] of Object.entries(plan.tables)) {
    const name = tableTo(c, t), key = (id) => { const i = id.indexOf(':'); return i < 0 || !same(t, c.table) || /^(?:same|both|own)/.test(id) ? id : `${id.slice(0, i + 1)}${columnTo(c, t, id.slice(i + 1))}`; }, keys = (o = {}) => Object.fromEntries(Object.entries(o).map(([k, v]) => [ids.get(k) || key(k), v])), date = e.date ? columnTo(c, t, e.date) : '', ids = new Map();
    const own = (e.own || []).map(o => {
      let made = null;
      if (findTable(readForGym(after), name)) { if (o.with && !o.with.includes('|')) made = against(after, name, date, tableTo(c, o.with)); else if (o.with) made = against(after, name, date, o.with); else if (o.id.startsWith('both:')) { const cols = o.id.slice(5).split('+').map(n => columnTo(c, t, n)), at = findTable(readForGym(after), name); if (o.id.length < 80 && cols.every(n => findColumn(at, n))) made = bothOf(after, name, date, cols); } }
      if (made) { ids.set(o.id, made.id); return { ...o, ...made, stop: o.stop }; } return o;
    });
    tables[name] = { ...e, ...(date || e.date ? { date } : {}), on: keys(e.on), stop: keys(e.stop), band: keys(e.band), own };
  }
  let next = { ...plan, after: plan.after ? tableTo(c, plan.after) : '', tables };
  const want = usedTables(before, plan).map(t => tableTo(c, t));      // 이름이 바뀌면 “처음에 켜 둘 표”도 달라질 수 있다
  for (const t of tablesOf(after).map(x => x.table)) if (has(want, t) !== has(usedTables(after, next), t)) next = withTable(next, t, { use: has(want, t) });
  return next;
}
function planBroken(before, after, plan, next, c) {
  const out = [], want = usedTables(before, plan).map(t => tableTo(c, t)), now = usedTables(after, next), say = (level, table, what) => out.push({ card: table, level, what });
  for (const t of want) if (!has(now, t)) say('위험', t, '이 표의 검사가 모두 꺼져요. 아무것도 울리지 않아서 멀쩡해 보여요');
  for (const t of now) if (!has(want, t)) say('주의', t, '켜지 않은 표의 검사가 켜져요');
  for (const [t, e] of Object.entries(plan.tables)) {
    const name = tableTo(c, t), n = next.tables[name] || next.tables[t]; if (!findTable(readForGym(before), t) || !has(now, name) || !n) continue;
    const old = checksOf(before, plan, t), left = new Set(checksOf(after, next, name).map(x => x.id));
    for (const k of uniq(Object.keys({ ...n.on, ...n.stop, ...n.band }))) if (!left.has(k)) { const x = old.find(o => o.id === k); if (x) say('주의', t, `“${x.title}”에 정해 둔 것이 풀려요`); }
    const key = (x) => (same(t, c.table) && x.column ? `${x.kind}:${columnTo(c, t, x.column)}` : x.id), quiet = has(want, name) ? old.filter(x => x.on && !x.own && !left.has(key(x)) && !(x.id in (e.on || {}))) : [];
    if (quiet.length) say('주의', t, `추천하던 검사가 빠져요: ${quiet.map(x => x.title).slice(0, 3).join(', ')}${quiet.length > 3 ? ` 외 ${quiet.length - 3}개` : ''}. 새 이름만 보고는 무슨 칸인지 알 수 없어서예요`);
    if (n.date && !findColumn(findTable(readForGym(after), name), n.date)) say('위험', t, '하루를 나누는 날짜 칸이 없어져 다른 칸으로 나눠요');
  }
  for (const [t, n] of Object.entries(next.tables)) for (const o of n.own || []) { const col = c.kind === 'rename' || c.kind === 'drop', hit = col ? says(o.sql, c.column) && (same(t, c.table) || says(o.sql, c.table)) && !(c.kind === 'rename' && says(o.sql, c.to)) : c.kind !== 'type' && says(o.sql, c.table); if (hit) say('위험', t, `직접 만든 검사 “${o.title}”의 SQL이 옛 이름을 찾다가 멈춰요`); }
  return out;
}

// ── 파이프라인 ───────────────────────────────────────────────
const errorsOf = (doc) => { const { at } = shape(doc); return doc.nodes.flatMap(n => at[n.id].errors.map(e => `${n.id} ${e}`)); };
const inCols = (doc, got, id) => { const e = doc.edges.find(x => x.to === id); return e ? got.at[e.from]?.cols || [] : []; };
export function movePipe(doc, c) {
  let next = doc; const got = shape(doc);
  for (const n of doc.nodes) {
    if (!['table', 'save'].includes(n.kind) || plain(n.conf.table) !== plain(c.table)) continue;
    if (c.kind === 'renameTable') { next = setConf(next, n.id, { table: /^public\./i.test(n.conf.table) ? `public.${c.to}` : c.to }); continue; }
    const swap = (x) => (same(x, c.column) ? c.to : x);
    if (n.kind === 'table') {                                                   // 읽은 바로 뒤에서 옛 이름으로 돌려놓으면, 그 뒤의 상자는 하나도 안 바뀐다
      const cols = n.conf.columns || [], old = cols.find(x => same(x.name, c.column)); if (!old) continue;
      next = setConf(next, n.id, { columns: cols.map(x => (x === old ? { ...x, name: c.to } : x)), day: swap(n.conf.day) });
      for (const e of doc.edges.filter(x => x.from === n.id)) next = wedge(next, e.to, e.port, 'select', { items: cols.map(x => (x === old ? { col: c.to, as: old.name } : { col: x.name, as: '' })) }, `${c.to}을(를) ${old.name}(으)로 읽기`);
    } else {
      const cols = inCols(doc, got, n.id), old = cols.find(x => same(x.name, c.column)); if (!old) continue;
      next = wedge(next, n.id, 'in', 'select', { items: cols.map(x => ({ col: x.name, as: x === old ? c.to : '' })) }, `${old.name}을(를) ${c.to}(으)로 저장`);
      next = setConf(next, n.id, { day: swap(n.conf.day), keys: (n.conf.keys || []).map(swap) });
    }
  }
  return next.nodes.length > MAX_NODES ? doc : next;
}
/** doc이 after에 없는 것을 읽거나 넣나 */
function pipeBroken(before, after, doc) {
  const a = readForGym(before), b = readForGym(after), got = shape(doc), out = [], name = (n) => n.name || n.conf.table, say = (n, level, what) => out.push({ card: name(n), level, what }); let turned = doc;
  for (const n of doc.nodes) {
    if (!['table', 'save'].includes(n.kind) || !n.conf.table) continue; const at = plain(n.conf.table), was = findTable(a, at), now = findTable(b, at); if (!was) { if (!now) continue; }
    if (!now) { say(n, '위험', `${n.conf.table} 표가 없어서 ${n.kind === 'table' ? '읽다가' : '넣다가'} 멈춰요`); continue; }
    const cols = n.kind === 'table' ? n.conf.columns || [] : inCols(doc, got, n.id), lost = cols.filter(x => !findColumn(now, x.name) && (!was || findColumn(was, x.name)));
    if (lost.length) say(n, '위험', `${lost.map(x => x.name).join(', ')} 칸이 없어서 ${n.kind === 'table' ? '읽다가' : '넣다가'} 멈춰요`);
    if (n.kind === 'table' && was) { const kind = (d, t, x) => { const i = findColumn(t, x.name); return i && kindOf(typeIn(d, i.col)); }; turned = setConf(turned, n.id, { columns: cols.map(x => { const k = kind(b, now, x); return k && k !== kind(a, was, x) ? { ...x, kind: k } : x; }) }); }
  }
  const old = new Set(errorsOf(doc)); for (const e of errorsOf(turned)) if (!old.has(e)) { const [id, ...t] = e.split(' '); say(doc.nodes.find(n => n.id === id), '위험', `종류가 바뀌어서 멈춰요: ${t.join(' ')}`); }
  return out;
}

// ── 이미 받아 둔 코드 ────────────────────────────────────────
const martCols = (m) => new Map([[m.fact.table, [...m.fact.links, ...m.fact.attrs, ...m.fact.dates, ...m.fact.measures].map(x => bare(x.n))], ...m.dims.map(d => [d.table, [bare(d.key), bare(d.natural), ...d.cols.map(x => bare(x.n))]])]);
function codeHurt(before, after, plan, c) {
  const out = [], name = tableTo(c, c.table), touched = uniq([c.table, ...readForGym(before).tables.filter(t => keysOf(readForGym(before), t).some(k => same(k.to.name, c.table))).map(t => t.name)]);
  const sqls = (ddl, p) => usedTables(ddl, p).flatMap(t => checksOf(ddl, p, t).filter(x => x.on).map(x => x.sql));
  if (sqls(before, plan).some(s => says(s, c.column || c.table))) out.push({ tool: 'quality', title: 'quality.py', what: `검사가 옛 ${c.column ? '칸' : '표'}을 찾다가 멈춰요. 바꾼 뒤에 다시 받으세요. 바꾸는 날에는 “사라진 칸”으로도 울려요` });
  for (const f of factsOf(before).filter(x => has(touched, x.table)).slice(0, 4)) {
    const m = design(before, f.table), n = findTable(readForGym(after), tableTo(c, f.table)) ? design(after, tableTo(c, f.table)) : { why: 'x' }; if (m.why) continue;
    if (n.why) { out.push({ tool: 'mart', title: m.fact.table, what: '이 분석용 표를 더 채울 수 없어요' }); continue; }
    const a = martCols(m), b = martCols(n), lost = [...a].flatMap(([t, l]) => l.filter(x => !b.get(t)?.includes(x)).map(x => `${t}.${x}`)), fresh = [...b].flatMap(([t, l]) => l.filter(x => !a.get(t)?.includes(x)).map(x => `${t}.${x}`));
    if (lost.length || fresh.length) out.push({ tool: 'mart', title: m.fact.table, what: `${lost.length ? `${lost.slice(0, 3).join(', ')}${lost.length > 3 ? ` 외 ${lost.length - 3}` : ''} 칸이 없어지고` : '없어지는 칸은 없고'} ${fresh.length ? `${fresh.slice(0, 3).join(', ')}${fresh.length > 3 ? ` 외 ${fresh.length - 3}` : ''}이(가) 새로 생겨요` : '새로 생기는 칸은 없어요'}. 이미 채운 표가 있다면 지난 기록도 옮겨야 해요` });
    else if (m.daily !== n.daily) out.push({ tool: 'mart', title: m.fact.table, what: '표 모양은 그대로인데 날마다 채우는 SQL이 달라져요. 다시 받으세요' });
  }
  const own = ownOf(before, c.table); if (own) { const next = findTable(readForGym(after), name) && ownOf(after, name); if (JSON.stringify(own) !== JSON.stringify(next)) out.push({ tool: 'stream', title: `${own.says} 메시지`, what: c.kind === 'type' ? '메시지에 담는 종류가 바뀌어요. 받는 쪽이 두 종류를 다 읽게 고친 뒤에 보내는 쪽을 바꾸세요' : '받는 쪽이 옛 이름을 찾다가 빈 값을 넣거나 멈춰요. 받는 쪽부터 새 이름도 읽게 고치고, 그다음 보내는 쪽을 바꾸세요' }); }
  const click = clickOwn(before, c.table); if (click) { const key = c.column && [click.pk, click.at, click.lead].some(x => x && same(x, c.column)), q = (x) => `\`${x}\``; out.push({ tool: 'big', title: `ClickHouse ${c.table}`, what: c.kind === 'dropTable' ? '옮겨 오던 원본이 없어져요. 쌓아 둔 것은 그대로 남아요' : c.kind === 'renameTable' ? '하루치를 옮기는 SQL이 읽는 표 이름을 바꿔야 해요' : key ? `${c.column}은(는) 저장 순서에 든 칸이라 바꾸거나 지울 수 없어요. 새 표를 만들어 옮긴 뒤 이름을 맞바꾸세요` : c.kind === 'type' ? '같은 칸의 종류를 바꿔야 해요. 줄이 많으면 오래 걸려요' : `옮기는 SQL과 함께 바꾸세요: ALTER TABLE ${q(c.table)} ${c.kind === 'rename' ? `RENAME COLUMN ${q(c.column)} TO ${q(c.to)}` : `DROP COLUMN ${q(c.column)}`}` }); }
  return out;
}

/** 이 ERD를 바꾸면. world: {sql, boards: [{id, title, doc}], plan, pipes: [{id, title, doc}]}
 *  → {sql, broken: [{tool, id, title, items, left}], code, next: {boards, plan, pipes}} left: 함께 고쳐도 남는 것 */
export function whatIf(world, c) {
  const sql = applyChange(world.sql, c), before = forGym(world.sql).ddl, after = forGym(sql).ddl, move = isMove(c), broken = [], next = { boards: [], plan: null, pipes: [] };
  const gym = readForGym(before), t = findTable(gym, c.table), col = c.column && t && findColumn(t, c.column)?.col, moved = findTable(readForGym(after), move && c.kind === 'renameTable' ? c.to : c.table);
  const g = { ...c, table: t?.name || c.table, ...(col ? { column: col.name } : {}), ...(c.kind === 'renameTable' && moved ? { to: moved.name } : c.kind === 'rename' && moved ? { to: findColumn(moved, c.to)?.col.name || c.to } : {}) };      // 다른 DB의 ERD는 연습장 모양에서 이름의 대소문자가 다르다
  const put = (tool, id, title, items, left, save) => { if (items.length) { broken.push({ tool, id, title, items, left }); if (move) save(); } };
  for (const p of world.pipes) { const doc = move ? movePipe(p.doc, g) : p.doc; put('pipe', p.id, p.title, pipeBroken(before, after, p.doc), pipeBroken(before, after, doc), () => next.pipes.push({ ...p, doc })); }
  if (world.plan) { const doc = move ? movePlan(before, after, world.plan, g) : world.plan; put('quality', '', '데이터 지킴이', planBroken(before, after, world.plan, world.plan, g), planBroken(before, after, world.plan, doc, g), () => { next.plan = doc; }); }
  for (const b of world.boards) { const doc = move ? moveBoard(before, b.doc, g) : b.doc; put('board', b.id, b.title, boardBroken(before, after, b.doc, b.doc, g), boardBroken(before, after, b.doc, doc, g), () => next.boards.push({ ...b, doc })); }
  return { sql, broken, code: codeHurt(before, after, world.plan || { at: '06:30', after: '', tables: {} }, g), next };
}

/** 쓰고 있는 DB를 멈추지 않고 바꾸는 차례: [{say, sql}] */
export function safeSteps(sql, c) {
  const doc = readForGym(sql), t = findTable(doc, c.table), col = c.column && t && findColumn(t, c.column)?.col, T = t?.tok.text, q = (n) => (/^[a-z_][a-z0-9_]*$/.test(n) ? n : `"${n.replaceAll('"', '""')}"`); if (!t) return [];
  if (c.kind === 'drop' || c.kind === 'dropTable') return [{ say: '읽거나 쓰는 곳을 모두 먼저 없애고 배포해요.' }, { say: '이름만 바꿔 며칠 두고 봐요. 아직 쓰는 곳이 있으면 여기서 오류가 나고, 바로 되돌릴 수 있어요.', sql: col ? `ALTER TABLE ${T} RENAME COLUMN ${col.tok.text} TO ${q(`old_${col.name}`)};` : `ALTER TABLE ${T} RENAME TO ${q(`old_${t.name}`)};` }, { say: '조용하면 지워요. 이것은 되돌릴 수 없으니 백업을 먼저 확인해요.', sql: col ? `ALTER TABLE ${T} DROP COLUMN ${q(`old_${col.name}`)};` : `DROP TABLE ${q(`old_${t.name}`)};` }];
  if (c.kind === 'renameTable') return [{ say: '이름을 바꾸면서, 옛 이름으로도 읽고 쓸 수 있는 뷰를 함께 둬요.', sql: `BEGIN;\nALTER TABLE ${T} RENAME TO ${q(c.to)};\nCREATE VIEW ${T} AS SELECT * FROM ${q(c.to)};\nCOMMIT;` }, { say: '쓰는 곳을 하나씩 새 이름으로 바꿔요.' }, { say: '옛 이름을 쓰는 곳이 없으면 뷰를 지워요.', sql: `DROP VIEW ${T};` }];
  const fresh = c.kind === 'rename' ? c.to : `new_${col.name}`, type = c.kind === 'rename' ? typeIn(doc, col).replace(/^(BIG|SMALL)?SERIAL/i, (_, a) => `${a || ''}INT`) : c.to, from = c.kind === 'rename' ? col.tok.text : `${col.tok.text}::${c.to}`;
  return [{ say: '새 칸을 옆에 만들어요. 있던 것은 그대로예요.', sql: `ALTER TABLE ${T} ADD COLUMN ${q(fresh)} ${type};` }, { say: '앱이 두 칸에 모두 쓰게 바꿔 배포해요. 이때부터 새 줄은 두 칸이 같아요.' }, { say: '지난 줄을 채워요. 줄이 많으면 번호를 나눠 조금씩 돌려요.', sql: `UPDATE ${T} SET ${q(fresh)} = ${from}\nWHERE ${q(fresh)} IS NULL AND ${col.tok.text} IS NOT NULL;` }, { say: '두 칸이 다른 줄이 0인지 봐요. 0이면 읽는 곳을 하나씩 새 칸으로 옮겨요.', sql: `SELECT COUNT(*) FROM ${T}\nWHERE ${q(fresh)} IS DISTINCT FROM ${from};` }, { say: '옛 칸을 쓰는 곳이 없으면 지워요. 비면 안 되는 칸이거나 기본 키·색인이 걸린 칸이었다면, 새 칸에 먼저 똑같이 걸어요.', sql: `ALTER TABLE ${T} DROP COLUMN ${col.tok.text};` }];
}

/** 도구 사이의 빈틈: [{level, what, why, tool, id, fix?: 새 계획, doing}] */
export function gapsOf(world) {
  const ddl = forGym(world.sql).ddl, doc = readForGym(ddl), plan = world.plan || { at: '06:30', after: '', tables: {} }, dated = tablesOf(ddl).map(t => t.table), on = world.plan ? usedTables(ddl, plan) : [], out = [], use = new Map(), need = (t, who) => { const x = findTable(doc, plain(t)); if (x) use.set(x.name, uniq([...(use.get(x.name) || []), who])); };
  for (const b of world.boards) {
    b.doc.cards.forEach(k => need(k.fact, `“${b.title}” 대시보드`));
    const bad = b.doc.cards.filter(k => cardFaults(ddl, k, b.doc.only).length); if (bad.length) out.push({ level: '위험', tool: 'board', id: b.id, what: `“${b.title}”의 카드 ${bad.length}개가 이미 어긋나 있어요`, why: `${bad.slice(0, 2).map(k => CARD[cardFaults(ddl, k, b.doc.only)[0]][1]).join('. ')}. ERD를 고친 뒤 대시보드를 따라 고치지 않은 것 같아요.` });
  }
  for (const p of world.pipes) {
    for (const n of p.doc.nodes.filter(x => x.kind === 'table')) { need(n.conf.table, `“${p.title}” 파이프라인`); const t = findTable(doc, plain(n.conf.table)), lost = t ? (n.conf.columns || []).filter(x => !findColumn(t, x.name)) : []; if (lost.length) out.push({ level: '위험', tool: 'pipe', id: p.id, what: `“${p.title}”이 ERD에 없는 칸을 읽어요`, why: `${n.conf.table}의 ${lost.map(x => x.name).join(', ')}. 둘 가운데 하나가 옛 모양이에요.` }); }
    const s = p.doc.schedule; for (const n of p.doc.nodes.filter(x => x.kind === 'save')) { const t = findTable(doc, plain(n.conf.table)); if (t && has(on, t.name) && s?.every === 'day' && !plan.after && minutes(plan.at) <= minutes(s.at)) out.push({ level: '위험', tool: 'quality', id: '', what: '표를 채우기 전에 검사해요', why: `“${p.title}”은 ${s.at || '06:00'}에 ${t.name}을(를) 채우는데 검사는 ${plan.at}에 돌아요. 날마다 “안 들어왔다”고 울려서, 곧 아무도 안 보게 돼요.`, fix: { ...plan, after: t.name }, doing: '채워지면 바로 검사하기' }); }
  }
  for (const [t, who] of use) if (dated.includes(t) && !has(on, t)) out.push({ level: '주의', tool: 'quality', id: '', what: `${t}을(를) 보는 곳은 있는데 지키는 검사가 없어요`, why: `${who.slice(0, 3).join(', ')}${who.length > 3 ? ` 외 ${who.length - 3}곳` : ''}이(가) 이 표를 써요. 안 들어오거나 겹쳐도 화면에는 그냥 숫자가 나와요.`, fix: withTable({ ...plan, tables: Object.fromEntries([...on.map(x => [x, { ...plan.tables[x], use: true }]), ...Object.entries(plan.tables).map(([k, v]) => [k, has(on, k) ? { ...v, use: true } : v])]) }, t, { use: true }), doing: '이 표도 지키기' });
  return out.sort((a, b) => (a.level === '위험' ? 0 : 1) - (b.level === '위험' ? 0 : 1));
}
/** 이 ERD의 표를 읽거나 채우는 파이프라인인가. item: /pipes/flow의 한 줄 */
export const touches = (sql, item) => { const doc = readForGym(forGym(sql).ddl); return [...item.reads, ...item.saves].some(t => findTable(doc, plain(t))); };
