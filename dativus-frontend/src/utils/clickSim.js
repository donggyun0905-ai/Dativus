// 큰 데이터 연습장의 ClickHouse 쪽: 진짜 줄을 만들어 고른 순서로 정렬하고, 질문마다 어디를 읽어야 하는지 ClickHouse의 규칙대로 센다 (순수 함수)
// 진짜와 같은 것: 8,192줄 한 묶음(그래뉼), 묶음의 첫 줄만 적은 색인, 파티션과 min/max로 건너뛰기. 압축은 실제로 LZ4로 눌러 본다.
export const GRAIN = 8192, DAYS = 90, START = Date.UTC(2026, 8, 27) / 1000;      // 2026-09-27 ~ 12-25
export const COLS = { event_id: ['UInt64', 8, '이벤트 번호 (모두 다름)'], ts: ['DateTime', 4, '일어난 때'], user_id: ['UInt32', 4, '회원 (5만 명)'], event: ['LowCardinality(String)', 1, '종류 (4가지)'], country: ['LowCardinality(String)', 1, '나라 (8곳)'], page: ['UInt16', 2, '화면 번호 (500개)'], price: ['UInt32', 4, '금액 (결제가 아니면 0)'] };
export const EVENTS = ['cart', 'pay', 'refund', 'view'], COUNTRIES = ['BR', 'DE', 'FR', 'IN', 'JP', 'KR', 'US', 'VN'];
/** 정렬이나 나누기에 쓸 수 있는 것: 칸 그대로나, 시각을 낮춘 것 */
export const KEYS = { event_id: '이벤트 번호', ts: '시각', day: '날짜', hour: '시간대까지의 시각', user_id: '회원', event: '종류', country: '나라', page: '화면' };
export const KEY_SQL = { day: 'toDate(ts)', hour: 'toStartOfHour(ts)' };
export const PARTS = { '': '나누지 않음', month: '달마다', day: '날마다', user: '회원 16묶음마다' };
const DAY = 86400, KST = 9 * 3600, floorTo = (v, n) => v - ((v + KST) % n), monthOf = (ts) => { const d = new Date((ts + KST) * 1000); return d.getUTCFullYear() * 100 + d.getUTCMonth() + 1; };

/** 지어낸 행동 기록. 같은 수면 늘 같은 줄. event_id는 0~2^53 안에서 모두 다르다 */
export function makeRows(n = 1_000_000) {
  let s = 20261227; const R = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const out = { n, event_id: new Float64Array(n), ts: new Uint32Array(n), user_id: new Uint32Array(n), event: new Uint8Array(n), country: new Uint8Array(n), page: new Uint16Array(n), price: new Uint32Array(n) }, home = new Uint8Array(50001);
  for (let u = 1; u <= 50000; u++) { const r = R(); home[u] = r < 0.55 ? 5 : r < 0.7 ? 6 : r < 0.8 ? 4 : Math.floor(R() * 8); }
  const step = (DAYS * DAY) / n;
  for (let i = 0; i < n; i++) {
    const u = 1 + Math.floor(50000 * R() ** 2), e = R(); out.event_id[i] = Math.floor(R() * 2 ** 21) * 2 ** 31 + i; out.ts[i] = START - KST + Math.floor(i * step + R() * step); out.user_id[i] = u; out.event[i] = e < 0.85 ? 3 : e < 0.95 ? 0 : e < 0.995 ? 1 : 2; out.country[i] = home[u]; out.page[i] = 1 + Math.floor(500 * R() ** 3); out.price[i] = out.event[i] === 1 || out.event[i] === 2 ? 1000 * (1 + Math.floor(R() * 90)) : 0;
  }
  return out;
}
/** i번째 줄의 정렬 값 */
export const keyAt = (rows, k, i) => (k === 'day' ? floorTo(rows.ts[i], DAY) : k === 'hour' ? floorTo(rows.ts[i], 3600) : rows[k][i]);
const partAt = (rows, by, i) => (by === 'month' ? monthOf(rows.ts[i]) : by === 'day' ? floorTo(rows.ts[i], DAY) : by === 'user' ? rows.user_id[i] % 16 : 0);

/** 고른 순서로 놓는다 → 파티션마다 {rows: 줄 번호들, marks: 묶음 첫 줄의 값들, 끝 줄의 값, 칸마다 min/max} */
export function layOut(rows, order, by = '') {
  const groups = new Map(); for (let i = 0; i < rows.n; i++) { const p = partAt(rows, by, i); let g = groups.get(p); if (!g) groups.set(p, g = []); g.push(i); }
  return { order, by, n: rows.n, parts: [...groups].sort((a, b) => a[0] - b[0]).map(([id, list]) => {
    const at = Uint32Array.from(list); let cols = order.map(k => { const c = new Float64Array(at.length); for (let j = 0; j < at.length; j++) c[j] = keyAt(rows, k, at[j]); return c; }); const idx = new Uint32Array(at.length).map((_, j) => j);
    if (cols.length) idx.sort((a, b) => { for (const c of cols) { const d = c[a] - c[b]; if (d) return d; } return a - b; });
    const sorted = idx.map(j => at[j]), marks = []; for (let j = 0; j < sorted.length; j += GRAIN) marks.push(cols.map(c => c[idx[j]])); marks.push(cols.map(c => c[idx[idx.length - 1]])); cols = null;
    const span = {}; for (const k of ['ts', 'user_id']) { let lo = Infinity, hi = -Infinity; for (const i of sorted) { const v = rows[k][i]; if (v < lo) lo = v; if (v > hi) hi = v; } span[k] = [lo, hi]; }
    return { id, rows: sorted, marks, span };
  }) };
}

/** 질문들. where: 칸 → [부터, 까지] (둘 다 포함) */
const day = (n) => START - KST + n * DAY;
export const QUERIES = [
  { id: 'user', title: '한 회원의 지난 7일 행동', say: '고객 문의가 왔을 때', where: { user_id: [777, 777], ts: [day(83), day(90) - 1] }, cols: ['ts', 'user_id', 'event', 'page'], sql: "SELECT ts, event, page FROM events WHERE user_id = 777 AND ts >= '2026-12-19 00:00:00' AND ts < '2026-12-26 00:00:00' ORDER BY ts" },
  { id: 'yesterday', title: '어제 종류마다 몇 번', say: '아침마다 보는 숫자', where: { ts: [day(89), day(90) - 1] }, cols: ['ts', 'event'], sql: "SELECT event, count() FROM events WHERE ts >= '2026-12-25 00:00:00' AND ts < '2026-12-26 00:00:00' GROUP BY event" },
  { id: 'sales', title: '한국의 지난 30일 매출', say: '나라별 보고서', where: { country: [5, 5], event: [1, 1], ts: [day(60), day(90) - 1] }, cols: ['ts', 'event', 'country', 'price'], sql: "SELECT toDate(ts) AS d, sum(price) FROM events WHERE country = 'KR' AND event = 'pay' AND ts >= '2026-11-26 00:00:00' AND ts < '2026-12-26 00:00:00' GROUP BY d ORDER BY d" },
  { id: 'page', title: '한 화면을 본 사람 수 (전체 기간)', say: '화면을 고친 뒤', where: { page: [120, 120], event: [3, 3] }, cols: ['user_id', 'event', 'page'], sql: "SELECT uniqExact(user_id) FROM events WHERE page = 120 AND event = 'view'" },
  { id: 'one', title: '이벤트 번호로 한 줄 찾기', say: '오류를 쫓을 때', where: { event_id: 'middle' }, cols: ['event_id', 'ts', 'user_id', 'event'], sql: 'SELECT ts, user_id, event FROM events WHERE event_id = {id}' },
];
export const whereOf = (rows, q) => (q.where.event_id === 'middle' ? { event_id: [rows.event_id[rows.n >> 1], rows.event_id[rows.n >> 1]] } : q.where);

/** 색인의 두 값 사이(양 끝 포함)에 조건에 맞는 줄이 있을 수 있나. ClickHouse처럼 앞 칸부터 하나씩 본다.
 *  두 값이 다르면 그 사이에 무엇이 있을지 모른다고 친다 (바로 이웃한 날짜여도 그렇다) */
function maybe(lo, hi, conds, k, left, right) {
  if (k === conds.length || (!left && !right)) return true;
  const c = conds[k], a = left ? lo[k] : -Infinity, b = right ? hi[k] : Infinity, has = (v) => !c || (v >= c[0] && v <= c[1]);
  if (left && right && a === b) return has(a) && maybe(lo, hi, conds, k + 1, true, true);
  return !c || (c[0] < b && c[1] > a) || (left && has(a) && maybe(lo, hi, conds, k + 1, true, false)) || (right && has(b) && maybe(lo, hi, conds, k + 1, false, true));
}
const lower = (k, r) => r && (k === 'day' ? [floorTo(r[0], DAY), floorTo(r[1] + 1, DAY)] : k === 'hour' ? [floorTo(r[0], 3600), floorTo(r[1] + 1, 3600)] : r);
/** 질문 하나가 읽는 묶음. 정렬 키에 시각이 여러 모양으로 있으면 ClickHouse는 조건을 하나에만 건다 (ts가 있으면 ts에) → {parts, allParts, grains, all, rows, bytes, hit: [파티션마다 묶음마다 0/1]} */
export function readFor(lay, where, cols) {
  const timeKey = lay.order.includes('ts') ? 'ts' : lay.order.find(k => k === 'day' || k === 'hour'), conds = lay.order.map(k => (k === 'day' || k === 'hour' || k === 'ts' ? (k === timeKey && where.ts ? lower(k, where.ts) : null) : where[k] || null)), hit = []; let grains = 0, all = 0, rows = 0, parts = 0;
  for (const p of lay.parts) {
    const n = p.marks.length - 1, h = new Uint8Array(n); all += n; hit.push(h);
    const out = (lay.by === 'user' ? where.user_id && where.user_id[0] === where.user_id[1] && where.user_id[0] % 16 !== p.id : lay.by && where.ts && (where.ts[1] < p.span.ts[0] || where.ts[0] > p.span.ts[1]));
    if (out) continue; let any = false;
    for (let g = 0; g < n; g++) if (maybe(p.marks[g], p.marks[g + 1], conds, 0, lay.order.length > 0, lay.order.length > 0)) { h[g] = 1; grains++; rows += Math.min(GRAIN, p.rows.length - g * GRAIN); any = true; }
    if (any) parts++;
  }
  return { parts, allParts: lay.parts.length, grains, all, rows, bytes: rows * cols.reduce((s, c) => s + COLS[c][1], 0), hit };
}

/** LZ4로 눌렀을 때의 크기 (ClickHouse의 기본 압축과 같은 방식). 내용은 만들지 않고 크기만 센다 */
export function lz4Size(b) {
  const n = b.length, table = new Int32Array(1 << 14).fill(-1), len = (x) => (x < 15 ? 0 : 1 + Math.floor((x - 15) / 255)); let out = 0, from = 0, i = 0, miss = 0;
  while (i + 12 < n) {
    const v = b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24), h = Math.imul(v, -1640531535) >>> 18, m = table[h]; table[h] = i;
    if (m >= 0 && i - m < 65536 && b[m] === b[i] && b[m + 1] === b[i + 1] && b[m + 2] === b[i + 2] && b[m + 3] === b[i + 3]) {
      let a = i, c = m; while (a > from && c > 0 && b[a - 1] === b[c - 1]) { a--; c--; }
      let e = i + 4, f = m + 4; while (e < n - 5 && b[e] === b[f]) { e++; f++; }
      const lit = a - from, mat = e - a - 4; out += 1 + len(lit) + lit + 2 + len(mat); i = from = e; miss = 0;
    } else { i += 1 + (miss++ >> 6); }
  }
  const lit = n - from; return out + 1 + len(lit) + lit;
}
/** 칸마다 눌린 크기 (바이트) → {칸: 크기}. 블록은 ClickHouse처럼 64KB 넘게 모이면 자른다 */
export function sizesOf(rows, lay, cols = Object.keys(COLS)) {
  const out = {};
  for (const c of cols) {
    const w = COLS[c][1]; let sum = 0;
    for (const p of lay.parts) {
      const per = Math.max(1, Math.ceil(65536 / (GRAIN * w))) * GRAIN;
      for (let s = 0; s < p.rows.length; s += per) {
        const m = Math.min(per, p.rows.length - s), buf = new Uint8Array(m * w), v = new DataView(buf.buffer);
        for (let j = 0; j < m; j++) { const x = rows[c][p.rows[s + j]]; if (w === 8) { v.setUint32(j * 8, x % 4294967296, true); v.setUint32(j * 8 + 4, Math.floor(x / 4294967296), true); } else if (w === 4) v.setUint32(j * 4, x, true); else if (w === 2) v.setUint16(j * 2, x, true); else buf[j] = x; }
        sum += lz4Size(buf) + 25;
      }
    }
    out[c] = sum;
  }
  return out;
}

/** 건너뛰기 색인(bloom_filter)을 단 칸으로 찾을 때: 그 값이 든 묶음만 남는다. 없는 묶음도 40개에 하나쯤은 있다고 잘못 말한다 (기본값 2.5%) */
export function skipBy(rows, lay, got, col, where) {
  const w = where[col]; if (!w || w[0] !== w[1]) return got;
  const hit = got.hit.map(h => h.slice()); let grains = 0, n = 0, wrong = 0;
  lay.parts.forEach((p, k) => hit[k].forEach((on, g) => { if (!on) return; const end = Math.min(p.rows.length, (g + 1) * GRAIN); let has = false; for (let i = g * GRAIN; i < end && !has; i++) has = rows[col][p.rows[i]] === w[0]; if (!has && (g * 7919 + k * 104729) % 40 !== 7) { hit[k][g] = 0; return; } if (!has) wrong++; grains++; n += end - g * GRAIN; }));
  return { ...got, hit, grains, rows: n, bytes: (got.bytes / Math.max(1, got.rows)) * n, wrong };
}
export const CLICK = { order: ['ts'], by: '', skip: '', sum: false };
let made;
/** 화면이 부르는 것 하나로: 설정 → 질문마다 읽은 양, 크기, 파티션 수. sum: 날짜·나라·종류별로 미리 더해 둔 표도 둔다 */
export function lookClick(input) {
  const c = { ...CLICK, ...input }, rows = (made ||= makeRows()), lay = layOut(rows, c.order, c.by), sizes = sizesOf(rows, lay), total = Object.values(sizes).reduce((a, b) => a + b, 0);
  const groups = c.sum ? DAYS * COUNTRIES.length * EVENTS.length : 0;
  const asks = QUERIES.map(q => { const w = whereOf(rows, q); let r = readFor(lay, w, q.cols); if (c.skip) r = skipBy(rows, lay, r, c.skip, w); if (c.sum && (q.id === 'yesterday' || q.id === 'sales')) r = { ...r, grains: 1, all: 1, rows: groups, bytes: groups * 24, hit: [new Uint8Array([1])], fromSum: true }; return { id: q.id, grains: r.grains, all: r.all, rows: r.rows, bytes: r.bytes, parts: r.parts, hit: r.hit.map(h => Array.from(h)), fromSum: !!r.fromSum }; });
  return { cfg: c, n: rows.n, asks, sizes, total, raw: rows.n * Object.values(COLS).reduce((a, x) => a + x[1], 0), parts: lay.parts.length, grains: lay.parts.reduce((a, p) => a + p.marks.length - 1, 0) };
}
