// 예시 데이터로 돌려 보기 (순수 함수). pipeCode.js가 만드는 파이썬과 같은 결과가 나와야 한다.
// 값: 빈 값은 null, 날짜와 시각은 1970년부터의 밀리초(시간대 없는 숫자), 나머지는 그대로.
import { KINDS, TESTS, UNITS, joinNames, listOf, shape, valueProblem } from './pipe.js';

const DAY = 86400000, isWhen = (k) => k === 'date' || k === 'time';

/** 적힌 글 → 값. 못 읽으면 undefined */
export function parse(kind, text) {
  if (text === null || text === undefined || text === '') return null;
  const v = String(text).trim();
  if (kind === 'text') return String(text);
  if (valueProblem(kind, v)) return undefined;
  if (kind === 'bool') return v === 'true';
  if (!isWhen(kind)) return Number(v);
  const [, y, mo, d, h = 0, mi = 0, s = 0] = v.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  return Date.UTC(+y, mo - 1, +d, kind === 'date' ? 0 : +h, kind === 'date' ? 0 : +mi, kind === 'date' ? 0 : +s);
}
/** 값 → 보이는 글 */
export function show(kind, v) {
  if (v === null || v === undefined) return '';
  if (kind === 'bool') return v ? '예' : '아니요';
  if (isWhen(kind)) { const t = new Date(v).toISOString(); return kind === 'date' ? t.slice(0, 10) : `${t.slice(0, 10)} ${t.slice(11, t.slice(17, 19) === '00' ? 16 : 19)}`; }
  return kind === 'num' ? String(Math.round(v * 1e4) / 1e4) : String(v);
}
const dayStart = (v) => Math.floor(v / DAY) * DAY, monthStart = (v) => { const d = new Date(v); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1); };
const unit = { day: dayStart, month: monthStart, year: (v) => new Date(v).getUTCFullYear(), hour: (v) => new Date(v).getUTCHours() };
const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const keyOf = (row, names) => JSON.stringify(names.map(n => row[n]));

function compare(op, v, x) {
  if (v === null) return op === '!=';                        // 비어 있는 줄은 “아니다”에서만 남는다
  switch (op) { case '=': return v === x; case '!=': return v !== x; case '>': return v > x; case '>=': return v >= x; case '<': return v < x; default: return v <= x; }
}

/** 상자 하나를 돌린다 → {rows, lost: 여기서 빠진 줄} */
function step(n, input, cols, day, source) {
  const c = n.conf, df = input.in || [], kind = (name) => cols.in?.find(x => x.name === name)?.kind;
  const inDay = (list, col) => [list.filter(r => r[col] !== null && r[col] >= day && r[col] < day + DAY), list.filter(r => r[col] === null || r[col] < day || r[col] >= day + DAY)];
  switch (n.kind) {
    case 'table': case 'csv': case 'api': { const [rows, lost] = c.day ? inDay(source, c.day) : [source, []]; return { rows, lost }; }
    case 'filter': {
      const rules = c.rules.map(r => ({ ...r, x: r.op === 'in' ? new Set(listOf(r.value).map(v => parse(kind(r.col), v))) : parse(kind(r.col), kind(r.col) === 'text' ? r.value : String(r.value ?? '')) ?? '' }));
      const ok = (row) => rules.every(r => { const v = row[r.col]; return r.op === 'null' ? v === null : r.op === 'notnull' ? v !== null : r.op === 'in' ? v !== null && r.x.has(v) : compare(r.op, v, r.x); });
      return { rows: df.filter(ok), lost: df.filter(r => !ok(r)) };
    }
    case 'derive': return { rows: df.map(row => {
      const out = { ...row };
      for (const d of c.items) {
        const a = out[d.a];
        if (d.op in UNITS) { out[d.as] = a === null ? null : unit[d.op](a); continue; }
        const b = /^-?\d+(\.\d+)?$/.test(String(d.b ?? '').trim()) ? Number(d.b) : out[d.b];
        out[d.as] = a === null || b === null || (d.op === '/' && b === 0) ? null : d.op === '+' ? a + b : d.op === '-' ? a - b : d.op === '*' ? a * b : a / b;
      }
      return out;
    }), lost: [] };
    case 'join': {
      const R = joinNames(cols.left, cols.right, c), by = new Map(), lost = [], rows = [];
      for (const r of input.right) if (r[c.rightKey] !== null) { if (!by.has(r[c.rightKey])) by.set(r[c.rightKey], []); by.get(r[c.rightKey]).push(r); }
      for (const l of input.left) {
        const mates = l[c.leftKey] === null ? [] : by.get(l[c.leftKey]) || [];
        if (mates.length) mates.forEach(m => rows.push({ ...l, ...Object.fromEntries(R.map(x => [x.as, m[x.name]])) }));
        else if (c.how === 'inner') lost.push(l); else rows.push({ ...l, ...Object.fromEntries(R.map(x => [x.as, null])) });
      }
      return { rows, lost };
    }
    case 'group': {
      const keys = c.keys.map(k => (k.by ? k.as : k.col)), sets = new Map();
      for (const row of df) { const r = { ...row }; c.keys.forEach(k => { if (k.by) r[k.as] = row[k.col] === null ? null : unit[k.by](row[k.col]); }); const id = keyOf(r, keys); if (!sets.has(id)) sets.set(id, []); sets.get(id).push(r); }
      const rows = [...sets.values()].map(list => {
        const out = Object.fromEntries(keys.map(k => [k, list[0][k]]));
        for (const g of c.aggs) {
          const v = g.fn === 'count' ? [] : list.map(r => r[g.col]).filter(x => x !== null), sum = () => v.reduce((a, b) => a + b, 0);
          out[g.as] = g.fn === 'count' ? list.length : g.fn === 'nunique' ? new Set(v).size : g.fn === 'sum' ? sum() : !v.length ? null : g.fn === 'mean' ? sum() / v.length : v.reduce((a, b) => (g.fn === 'max' ? (b > a ? b : a) : b < a ? b : a));
        }
        return out;
      });
      const blankLast = (a, b) => (a === null ? (b === null ? 0 : 1) : b === null ? -1 : order(a, b));
      return { rows: rows.sort((a, b) => keys.reduce((s, k) => s || blankLast(a[k], b[k]), 0)), lost: [] };
    }
    case 'dedupe': {
      const list = c.latest ? df.map((r, i) => [r, i]).sort((a, b) => { const x = a[0][c.latest], y = b[0][c.latest]; return (x === null ? (y === null ? 0 : -1) : y === null ? 1 : order(x, y)) || a[1] - b[1]; }).map(a => a[0]) : df;
      const pick = new Map();
      for (const r of list) { const k = keyOf(r, c.keys); if (c.latest || !pick.has(k)) pick.set(k, r); }
      const keep = new Set(pick.values());
      return { rows: list.filter(r => keep.has(r)), lost: list.filter(r => !keep.has(r)) };
    }
    case 'check': {
      const problems = [], bad = new Set();
      for (const r of c.rules) {
        if (r.test === 'rows') { if (df.length < Number(r.value)) problems.push(`줄이 ${df.length}개뿐이에요 (${r.value}개는 있어야 해요)`); continue; }
        const k = kind(r.col), v = (row) => row[r.col], times = new Map(), x = r.test === 'in' ? new Set(listOf(r.value).map(t => parse(k, t))) : parse(k, r.value);
        if (r.test === 'unique') df.forEach(row => times.set(v(row), (times.get(v(row)) || 0) + 1));
        const wrong = df.filter(row => (r.test === 'notnull' ? v(row) === null : v(row) !== null && (r.test === 'unique' ? times.get(v(row)) > 1 : r.test === 'min' ? v(row) < x : r.test === 'max' ? v(row) > x : !x.has(v(row)))));
        if (wrong.length) { problems.push(`${r.col} 칸: “${TESTS[r.test]}”에 어긋나는 줄 ${wrong.length}`); wrong.forEach(row => bad.add(row)); }
      }
      return { rows: df, lost: [], problems, bad };
    }
    case 'fill': return { rows: df.map(r => { const out = { ...r }; c.items.forEach(f => { if (out[f.col] === null) out[f.col] = kind(f.col) === 'text' ? String(f.value ?? '') : parse(kind(f.col), f.value); }); return out; }), lost: [] };
    case 'select': return { rows: df.map(r => Object.fromEntries(c.items.map(s => [s.as || s.col, r[s.col]]))), lost: [] };
    case 'save': { const [rows, lost] = c.mode === 'day' ? inDay(df, c.day) : [df, []]; return { rows, lost }; }
    default: return { rows: df, lost: [] };
  }
}

/** 표에 넣은 뒤의 모습. 넣을 수 없으면 까닭을 던진다 */
function store(table, rows, conf, day) {
  if (conf.mode === 'day') return [...table.filter(r => r[conf.day] === null || r[conf.day] < day || r[conf.day] >= day + DAY), ...rows];
  if (conf.mode === 'all') return [...rows];
  if (conf.mode === 'append') return [...table, ...rows];
  const at = new Map(table.map(r => [keyOf(r, conf.keys), r]));
  for (const r of rows) {
    const blank = conf.keys.find(k => r[k] === null);
    if (blank) throw new Error(`${blank} 칸이 비어 있는 줄이 있어서 저장할 수 없어요. 앞에서 걸러 주세요`);
    at.set(keyOf(r, conf.keys), r);
  }
  return [...at.values()];
}

/** 하루치를 한 번 돌린다. db는 바꾸지 않고 새것을 돌려준다. 실패하면 저장한 것이 모두 없던 일이 된다 */
export function runDay(doc, sources, day, db = {}) {
  const { order: ids, at: got } = shape(doc), at = {}, next = { ...db };
  let failed = null;
  for (const id of ids) {
    if (!got[id].ready) continue;
    const n = doc.nodes.find(x => x.id === id), from = got[id].from, need = KINDS[n.kind].inputs;
    const out = step(n, Object.fromEntries(need.map(p => [p, at[from[p]].rows])), Object.fromEntries(need.map(p => [p, got[from[p]].cols])), day, sources[sourceKey(n)] || []);
    at[id] = { ...out, seen: need.length ? at[from[need[0]]].rows.length : (sources[sourceKey(n)] || []).length };
    if (out.problems?.length && !failed) failed = { id, why: `검사에서 멈췄어요. ${out.problems.join(', ')}` };
    if (n.kind === 'save' && !failed) try { next[n.conf.table] = store(next[n.conf.table] || [], out.rows, n.conf, day); } catch (e) { failed = { id, why: e.message }; }
  }
  return { at, db: failed ? db : next, failed };
}

/** 어제까지 돌린 표 → 오늘 한 번 → 한 번 더 */
export function rehearse(doc, sources, day) {
  const before = runDay(doc, sources, day - DAY).db, once = runDay(doc, sources, day, before), twice = runDay(doc, sources, day, once.db);
  return { at: once.at, failed: once.failed, tables: [before, once.db, twice.db] };
}
export const sameRows = (a, b) => { const f = (l) => l.map(r => JSON.stringify(Object.entries(r).sort((x, y) => order(x[0], y[0])).map(([, v]) => (typeof v === 'number' ? Math.round(v * 1e6) / 1e6 : v)))).sort().join('\n'); return f(a) === f(b); };

// ── 예시 데이터 ──────────────────────────────────────────────

/** 같은 표를 읽는 상자들은 같은 예시를 쓴다 */
export const sourceKey = (n) => (n.kind === 'api' ? `api:${n.conf.url}|${n.conf.path}` : n.kind === 'csv' ? `csv:${n.conf.path}` : `table:${n.conf.table}`);

const WORDS = [[/status|state|상태/, ['paid', 'ready', 'cancelled']], [/e?mail|이메일/, ['kim@a.com', 'lee@a.com', 'park@a.com', 'choi@a.com', 'jung@a.com']], [/title|book|제목|책/, ['작은 책방', '파이썬 첫걸음', '바다의 하루', '별 이야기', '겨울 산책']],
  [/product|item|상품|품목/, ['펜', '공책', '컵', '가방', '모자']], [/categor|type|kind|분류|종류/, ['문구', '생활', '도서']], [/city|region|area|address|지역|주소|도시/, ['서울', '부산', '대구', '광주']], [/grade|level|등급/, ['일반', '단골', 'VIP']],
  [/method|pay|결제/, ['card', 'cash', 'transfer']], [/name|이름|user|member|회원/, ['김하나', '이두리', '박세찬', '최나래', '정다온']]];
const stamp = (v, kind) => { const d = new Date(v).toISOString(); return kind === 'date' ? d.slice(0, 10) : `${d.slice(0, 10)} ${d.slice(11, 16)}`; };

/** 읽는 상자마다 그럴듯한 줄을 만든다. 뒤에서 쓰는 조건 값을 섞어서 거르기·합치기의 앞뒤가 달라 보이게. 늘 같은 것이 나온다 */
export function makeSample(doc, day) {
  const out = {}, said = {};
  for (const n of doc.nodes) if (n.kind === 'filter') for (const r of n.conf.rules || []) if (!['null', 'notnull'].includes(r.op)) (said[r.col] ||= []).push(...(r.op === 'in' ? listOf(r.value) : [String(r.value ?? '')]).filter(Boolean));
  const looked = new Set(doc.nodes.filter(n => n.kind === 'join').map(n => { const e = doc.edges.find(x => x.to === n.id && x.port === 'right'), s = e && doc.nodes.find(x => x.id === e.from); return s && KINDS[s.kind].group === '가져오기' ? sourceKey(s) : ''; }));
  const twice = doc.nodes.some(n => n.kind === 'dedupe');
  for (const n of doc.nodes) {
    if (KINDS[n.kind].group !== '가져오기' || out[sourceKey(n)]) continue;
    const cols = (n.conf.columns || []).filter(c => c.name), right = looked.has(sourceKey(n)), small = right && !n.conf.day, count = small ? 5 : 8, own = cols.find(c => /^(id|번호)$/i.test(c.name)) || (small ? cols[0] : null);
    const rows = Array.from({ length: count }, (_, i) => Object.fromEntries(cols.map((c, k) => {
      const spin = i * 7 + k * 3, low = c.name.toLowerCase(), hints = said[c.name] || [];
      if (c === own && (c.kind === 'int' || c.kind === 'num')) return [c.name, String((right ? 1 : 101) + i)];
      if (c.kind === 'int' && /(_id|Id|번호)$/.test(c.name)) return [c.name, String([3, 1, 4, 1, 5, 9, 2, 3][i % 8])];       // 9번은 짝이 없다
      if (isWhen(c.kind)) {                                    // 앞날 밤 하나, 그날 여럿, 다음 날 새벽 하나
        const slot = small ? day - (i + 3) * 9 * DAY : i === 0 ? day - 10 * 60000 : i === count - 1 ? day + DAY + 10 * 60000 : i === 1 ? day - 5 * 3600000 : day + (8 + i * 2) * 3600000 + ((spin * 11) % 60) * 60000;
        return [c.name, stamp(slot, c.kind)];
      }
      if (c.kind === 'bool') return [c.name, spin % 3 ? 'true' : 'false'];
      if (c.kind === 'text') {
        const pool = [...new Set([...hints, ...(WORDS.find(([re]) => re.test(low))?.[1] || ['가', '나', '다', '라'])])];
        return [c.name, i === 5 && !small && !hints.length ? '' : pool[(small ? i : hints.length ? (i * 2 + 1) % 5 : spin) % pool.length]];
      }
      const near = hints.map(Number).filter(Number.isFinite)[0], base = c.kind === 'num' ? [12000, 18000, 45000, 7500, 32000, 9000, 26500, 15000] : [2, 1, 5, 3, 1, 4, 2, 6];
      return [c.name, near !== undefined ? String(near + [-2, 1, 0, 3, -1, 5, 2, -3][i % 8]) : i === 6 && !small ? '' : String(base[(i + k) % 8])];
    })));
    if (twice && !small && rows.length > 3) rows.splice(4, 0, { ...rows[3] });
    out[sourceKey(n)] = rows;
  }
  return out;
}

/** 예시(글) → 돌릴 수 있는 값. bad: 못 읽은 칸 ['열쇠|줄|칸'] */
export function readSample(doc, raw) {
  const sources = {}, bad = new Set();
  for (const n of doc.nodes) {
    if (KINDS[n.kind].group !== '가져오기') continue;
    const key = sourceKey(n);
    sources[key] = (raw[key] || []).map((r, i) => ({ ...sources[key]?.[i], ...Object.fromEntries((n.conf.columns || []).map(c => { const v = parse(c.kind, r[c.name]); if (v === undefined) bad.add(`${key}|${i}|${c.name}`); return [c.name, v ?? null]; })) }));
  }
  return { sources, bad };
}
/** 예시에서 처리할 날: 고른 날, 없으면 예약을 시작한 날의 하루 전 */
export const sampleDay = (doc) => doc.sample?.day || stamp((parse('date', doc.schedule?.start) ?? Date.UTC(2026, 0, 1)) - DAY, 'date');
/** 고친 표는 고친 대로, 나머지는 만든 것으로 */
export const samplesOf = (doc) => ({ ...makeSample(doc, parse('date', sampleDay({ ...doc, sample: null }))), ...(doc.sample?.tables || {}) });
