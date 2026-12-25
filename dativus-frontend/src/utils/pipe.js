// 데이터 파이프라인 그림 (순수 함수). 원본은 상자와 선이고, 코드는 여기서 만들어진다 (pipeCode.js).
// doc = {nodes: [{id, kind, name, x, y, conf}], edges: [{from, to, port}], schedule: {every, at, start}}
// 상자마다 들어오는 칸에서 나가는 칸을 셈해, 없는 칸을 쓰거나 타입이 안 맞는 것을 코드가 되기 전에 잡는다.

export const KINDS = {
  table: { name: 'DB 표 읽기', group: '가져오기', inputs: [], hint: 'PostgreSQL 표에서 읽어요' },
  csv: { name: 'CSV 읽기', group: '가져오기', inputs: [], hint: '파일에서 읽어요' },
  api: { name: '인터넷에서 읽기', group: '가져오기', inputs: [], hint: '공공데이터나 날씨 같은 API에서 JSON을 받아요' },
  filter: { name: '거르기', group: '다듬기', inputs: ['in'], hint: '조건에 맞는 줄만 남겨요' },
  derive: { name: '칸 만들기', group: '다듬기', inputs: ['in'], hint: '계산하거나 날짜만 뽑아 새 칸을 만들어요' },
  join: { name: '합치기', group: '다듬기', inputs: ['left', 'right'], hint: '두 표를 같은 값끼리 옆으로 붙여요' },
  group: { name: '묶어 세기', group: '다듬기', inputs: ['in'], hint: '날짜별 매출처럼 묶어서 더하거나 세요' },
  dedupe: { name: '중복 빼기', group: '다듬기', inputs: ['in'], hint: '같은 것이 여러 줄이면 하나만 남겨요' },
  fill: { name: '빈 값 채우기', group: '다듬기', inputs: ['in'], hint: '비어 있는 칸에 정한 값을 넣어요' },
  select: { name: '칸 고르기', group: '다듬기', inputs: ['in'], hint: '필요한 칸만 남기고 이름을 바꿔요' },
  check: { name: '검사하기', group: '지키기', inputs: ['in'], hint: '이상한 데이터가 있으면 저장하기 전에 멈춰요' },
  save: { name: '표에 저장', group: '저장', inputs: ['in'], hint: 'PostgreSQL 표에 넣어요' },
};
export const TYPES = { int: '정수', num: '소수·돈', text: '글', bool: '예·아니요', date: '날짜', time: '날짜와 시각' };
export const OPS = { '=': '같다', '!=': '아니다', '>': '크다', '>=': '크거나 같다', '<': '작다', '<=': '작거나 같다', in: '이 가운데 하나', null: '비어 있다', notnull: '비어 있지 않다' };
export const AGGS = { sum: '더하기', mean: '평균', max: '가장 큰 값', min: '가장 작은 값', count: '줄 수', nunique: '서로 다른 개수' };
export const TESTS = { notnull: '비어 있지 않다', unique: '겹치지 않는다', min: '이 값 이상이다', max: '이 값 이하다', in: '이 가운데 하나다', rows: '줄이 이만큼은 있다' };
export const UNITS = { day: '날짜만', month: '달만', year: '연도', hour: '몇 시' };
export const SAVES = { day: '하루치만 갈아 끼우기', upsert: '있으면 고치고 없으면 넣기', all: '전부 지우고 새로 넣기', append: '그냥 뒤에 붙이기' };
export const SAVE_WHY = {
  day: '그날 것을 지우고 다시 넣어요. 두 번 돌려도 결과가 같아요.', upsert: '키가 같은 줄은 새 값으로 바꿔요. 두 번 돌려도 결과가 같아요.',
  all: '작은 표에 알맞아요. 실패하면 지우기 전으로 돌아가요.', append: '두 번 돌리면 같은 줄이 두 번 쌓여요. 기록만 쌓는 표가 아니면 다른 방법을 쓰세요.',
};
export const MAX_NODES = 60;

const whenLike = (k) => k === 'date' || k === 'time', numLike = (k) => k === 'int' || k === 'num';

/** SQL 타입 → 여기서 쓰는 종류 */
export function kindOf(type) {
  const t = type.toUpperCase();
  if (/^TINYINT\s*\(\s*1\s*\)|^BOOL/.test(t)) return 'bool';
  if (/^(BIG|SMALL|TINY|MEDIUM)?INT|SERIAL/.test(t)) return 'int';
  if (/^(DEC|NUM|FLOAT|DOUBLE|REAL|MONEY)/.test(t)) return 'num';
  if (/^(TIMESTAMP|DATETIME)/.test(t)) return 'time';
  return /^DATE\b/.test(t) ? 'date' : 'text';
}

export function nameProblem(name, what = '이름') {
  const n = String(name ?? '').trim();
  if (!n) return `${what}을 적어 주세요`;
  if (n.length > 60) return `${what}이 너무 길어요 (60자까지)`;
  return /["'`[\];:,()\n\r\t\\%{}]|--|\/\*/.test(n) ? `${what}에는 따옴표·괄호·쉼표·쌍점을 쓸 수 없어요` : '';
}
/** `public.orders`처럼 앞에 스키마가 붙은 표 이름까지 */
const tableProblem = (name) => (String(name ?? '').split('.').length > 2 ? '표 이름에 점은 하나만 쓸 수 있어요' : String(name ?? '').split('.').map(p => nameProblem(p, '표 이름')).find(Boolean) || '');

/** 적은 값이 이 종류로 읽히나. 읽히면 '' */
export function valueProblem(kind, value) {
  const v = String(value ?? '').trim();
  if (!v && kind !== 'text') return '값을 적어 주세요';
  if (kind === 'int' && !/^-?\d{1,18}$/.test(v)) return `“${v}”은(는) 정수가 아니에요`;
  if (kind === 'num' && !/^-?\d{1,18}(\.\d{1,12})?$/.test(v)) return `“${v}”은(는) 숫자가 아니에요`;
  if (kind === 'bool' && !/^(true|false)$/.test(v)) return '예나 아니요를 골라 주세요';
  if (whenLike(kind)) {
    const m = v.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/), d = m && new Date(Date.UTC(+m[1], m[2] - 1, +m[3]));
    if (!m || d.getUTCDate() !== +m[3] || d.getUTCMonth() !== m[2] - 1 || +(m[4] || 0) > 23 || +(m[5] || 0) > 59 || +(m[6] || 0) > 59) return `“${v}”은(는) 날짜가 아니에요. 2026-12-25처럼 적어 주세요`;
  }
  return '';
}
export const listOf = (value) => String(value ?? '').split(',').map(x => x.trim()).filter(Boolean);

const newColumn = (out, name, kind, err) => {
  const p = nameProblem(name, '새 칸 이름');
  if (p) err(p); else if (out.some(c => c.name === name)) err(`${name} 칸이 두 번 나와요`); else out.push({ name, kind });
};

/** 인터넷 주소: https만, 열쇠는 주소에 적지 못하게 */
function apiProblems(c) {
  const out = [], url = String(c.url || ''), holes = url.match(/\{[^}]*\}?/g) || [];
  if (!/^https?:\/\/[^\s"'\\<>`]+$/.test(url)) out.push('https://로 시작하는 주소를 적어 주세요');
  if (holes.some(h => !['{day}', '{day8}', '{page}'].includes(h))) out.push('주소의 { } 안에는 day, day8, page만 쓸 수 있어요');
  if (/[?&](?:[a-z_]*key|[a-z_]*token|secret|password)=(?!\{)[^&]{6,}/i.test(url)) out.push('열쇠(인증키)를 주소에 적지 마세요. 코드에 남아 새어 나가요. 아래 “열쇠”에서 골라 주세요');
  if (c.path && !/^[\p{L}\p{N}_-]+(\.[\p{L}\p{N}_-]+)*$/u.test(c.path)) out.push('목록 자리는 response.body.items처럼 점으로 이어 적어 주세요');
  if ((c.columns || []).some(x => x.from && !/^[\p{L}\p{N}_-]+(\.[\p{L}\p{N}_-]+)*$/u.test(x.from))) out.push('자료 속 이름은 main.temp처럼 점으로 이어 적어 주세요');
  if (c.auth && c.auth !== 'none' && !/^[A-Za-z][A-Za-z0-9_-]{0,40}$/.test(c.authName || '')) out.push('열쇠의 이름을 적어 주세요 (예: serviceKey)');
  return out;
}
/** 하루치만 가져오는 상자인가 */
export const readsDay = (n) => KINDS[n.kind].group === '가져오기' && !!(n.conf.day || /\{day8?\}/.test(n.conf.url || ''));

/** 상자 하나: 들어오는 칸들 → {cols, errors} */
function pass(node, input) {
  const conf = node.conf || {}, errors = [], err = (t) => { if (t && !errors.includes(t)) errors.push(t); };
  const cols = input.in || [], find = (name, list = cols) => { const c = list.find(x => x.name === name); if (!c) err(name ? `${name} 칸이 앞 단계에 없어요` : '칸을 골라 주세요'); return c; };
  let out = [];
  if (node.kind === 'table' || node.kind === 'csv' || node.kind === 'api') {
    if (node.kind === 'table') err(tableProblem(conf.table)); else if (node.kind === 'api') apiProblems(conf).forEach(err); else if (!/^[\p{L}\p{N}_./ -]+\.csv$/iu.test(conf.path || '') || /(^|\/)\.\.(\/|$)/.test(conf.path)) err('파일 자리를 data/orders.csv처럼 적어 주세요');
    for (const c of conf.columns || []) newColumn(out, c.name, c.kind in TYPES ? c.kind : 'text', err);
    if (!out.length) err('읽을 칸을 적어 주세요');
    if (conf.day && !whenLike(find(conf.day, out)?.kind)) err(`${conf.day} 칸은 날짜가 아니라서 하루치를 고를 수 없어요`);
  } else if (node.kind === 'filter') {
    if (!conf.rules?.length) err('조건을 하나 넣어 주세요');
    for (const r of conf.rules || []) {
      const c = find(r.col);
      if (!c || r.op === 'null' || r.op === 'notnull') continue;
      if (!(r.op in OPS)) err('조건을 골라 주세요');
      if (r.op === 'in') { if (!listOf(r.value).length) err(`${c.name}: 값을 쉼표로 나눠 적어 주세요`); listOf(r.value).forEach(v => { const p = valueProblem(c.kind, v); if (p) err(`${c.name}: ${p}`); }); } else {
        if (c.kind === 'bool' && r.op !== '=' && r.op !== '!=') err(`${c.name}: 예·아니요 칸은 크기를 견줄 수 없어요`);
        const p = valueProblem(c.kind, r.value);
        if (p) err(`${c.name}: ${p}`);
      }
    }
    out = cols;
  } else if (node.kind === 'derive') {
    out = [...cols];
    if (!conf.items?.length) err('만들 칸을 하나 넣어 주세요');
    for (const d of conf.items || []) {
      const a = find(d.a, out);
      if (d.op in UNITS) {
        if (a && !whenLike(a.kind)) err(`${a.name} 칸은 날짜가 아니에요`);
        if (a && d.op === 'hour' && a.kind === 'date') err(`${a.name} 칸에는 시각이 없어요`);
        newColumn(out, d.as, d.op === 'day' || d.op === 'month' ? 'date' : 'int', err);
      } else if (['+', '-', '*', '/'].includes(d.op)) {
        const typed = /^-?\d+(\.\d+)?$/.test(String(d.b ?? '').trim()), b = typed ? { kind: /\./.test(d.b) ? 'num' : 'int' } : find(d.b, out);
        if (a && !numLike(a.kind)) err(`${a.name} 칸은 숫자가 아니라서 계산할 수 없어요`);
        if (b?.name && !numLike(b.kind)) err(`${b.name} 칸은 숫자가 아니라서 계산할 수 없어요`);
        if (typed && d.op === '/' && +d.b === 0) err('0으로 나눌 수 없어요');
        newColumn(out, d.as, d.op === '/' || a?.kind === 'num' || b?.kind === 'num' ? 'num' : 'int', err);
      } else err('어떻게 만들지 골라 주세요');
    }
  } else if (node.kind === 'join') {
    const L = input.left || [], R = input.right || [], a = find(conf.leftKey, L), b = find(conf.rightKey, R);
    if (a && b && a.kind !== b.kind && !(numLike(a.kind) && numLike(b.kind)) && !(whenLike(a.kind) && whenLike(b.kind))) err(`${a.name}(${TYPES[a.kind]})와 ${b.name}(${TYPES[b.kind]})는 종류가 달라서 맞춰 볼 수 없어요`);
    out = [...L];
    for (const m of joinNames(L, R, conf)) out.push({ name: m.as, kind: m.kind });
  } else if (node.kind === 'group') {
    if (!conf.keys?.length) err('무엇별로 묶을지 골라 주세요');
    for (const k of conf.keys || []) {
      const c = find(k.col);
      if (!c) continue;
      if (k.by && !whenLike(c.kind)) err(`${c.name} 칸은 날짜가 아니에요`);
      newColumn(out, k.by ? k.as : c.name, k.by ? 'date' : c.kind, err);
    }
    if (!conf.aggs?.length) err('무엇을 셀지 하나 넣어 주세요');
    for (const g of conf.aggs || []) {
      if (g.fn === 'count') { newColumn(out, g.as, 'int', err); continue; }
      const c = find(g.col);
      if (!(g.fn in AGGS)) err('어떻게 셀지 골라 주세요');
      if (c && (g.fn === 'sum' || g.fn === 'mean') && !numLike(c.kind)) err(`${c.name} 칸은 숫자가 아니라서 ${AGGS[g.fn]}를 할 수 없어요`);
      if (c && (g.fn === 'max' || g.fn === 'min') && (c.kind === 'text' || c.kind === 'bool')) err(`${c.name} 칸은 크기를 견줄 수 없어요`);
      newColumn(out, g.as, g.fn === 'nunique' ? 'int' : g.fn === 'mean' ? 'num' : c?.kind || 'num', err);
    }
  } else if (node.kind === 'dedupe') {
    if (!conf.keys?.length) err('무엇이 같으면 중복인지 골라 주세요');
    (conf.keys || []).forEach(k => find(k));
    if (conf.latest) find(conf.latest);
    out = cols;
  } else if (node.kind === 'check') {
    if (!conf.rules?.length) err('검사할 것을 하나 넣어 주세요');
    for (const r of conf.rules || []) {
      if (!(r.test in TESTS)) { err('무엇을 검사할지 골라 주세요'); continue; }
      if (r.test === 'rows') { const p = valueProblem('int', r.value); if (p || +r.value < 1) err('줄 수는 1 이상의 정수로 적어 주세요'); continue; }
      const c = find(r.col);
      if (!c || r.test === 'notnull' || r.test === 'unique') continue;
      if (r.test === 'in') { if (!listOf(r.value).length) err(`${c.name}: 값을 쉼표로 나눠 적어 주세요`); listOf(r.value).forEach(v => { const p = valueProblem(c.kind, v); if (p) err(`${c.name}: ${p}`); }); continue; }
      if (c.kind === 'text' || c.kind === 'bool') { err(`${c.name} 칸은 크기를 견줄 수 없어요`); continue; }
      const p = valueProblem(c.kind, r.value);
      if (p) err(`${c.name}: ${p}`);
    }
    out = cols;
  } else if (node.kind === 'fill') {
    if (!conf.items?.length) err('채울 칸을 하나 넣어 주세요');
    for (const f of conf.items || []) { const c = find(f.col); const p = c && valueProblem(c.kind, f.value); if (p) err(`${c.name}: ${p}`); }
    out = cols;
  } else if (node.kind === 'select') {
    if (!conf.items?.length) err('남길 칸을 골라 주세요');
    for (const s of conf.items || []) { const c = find(s.col); if (c) newColumn(out, s.as || c.name, c.kind, err); }
  } else if (node.kind === 'save') {
    err(tableProblem(conf.table));
    if (!(conf.mode in SAVES)) err('어떻게 저장할지 골라 주세요');
    if (conf.mode === 'day') { const c = find(conf.day); if (c && !whenLike(c.kind)) err(`${c.name} 칸은 날짜가 아니에요`); }
    if (conf.mode === 'upsert') { if (!conf.keys?.length) err('무엇이 같으면 같은 줄인지 골라 주세요'); (conf.keys || []).forEach(k => find(k)); }
    out = cols;
  }
  return { cols: out, errors };
}

/** 합칠 때 오른쪽에서 가져오는 칸들. 왼쪽에 같은 이름이 있으면 앞에 표시를 붙인다 */
export function joinNames(left, right, conf) {
  const used = new Set(left.map(c => c.name)), out = [];
  for (const c of right) {
    if (c.name === conf.rightKey) continue;
    let as = c.name;
    if (used.has(as)) as = `right_${c.name}`;
    for (let i = 2; used.has(as); i++) as = `right_${c.name}_${i}`;
    used.add(as);
    out.push({ name: c.name, as, kind: c.kind });
  }
  return out;
}

/** 전체를 앞에서부터 셈한다 → {order, at: {id: {cols, errors, ready}}} */
export function shape(doc) {
  const nodes = new Map(doc.nodes.map(n => [n.id, n])), at = {}, order = [], state = {};
  const into = (id) => Object.fromEntries(doc.edges.filter(e => e.to === id && nodes.has(e.from)).map(e => [e.port, e.from]));
  const visit = (id) => {
    if (state[id]) return;
    state[id] = 1;
    const n = nodes.get(id), from = into(id), need = KINDS[n.kind].inputs;
    Object.values(from).forEach(visit);
    const missing = need.filter(p => !from[p]);
    const looped = Object.values(from).some(f => !at[f]);
    const got = pass(n, Object.fromEntries(need.filter(p => from[p]).map(p => [p, at[from[p]]?.cols || []])));
    const errors = looped ? ['선이 돌고 돌아요. 앞으로만 이어 주세요'] : missing.length ? [need.length > 1 ? `${missing.map(p => (p === 'left' ? '위쪽(왼쪽 표)' : '아래쪽(오른쪽 표)')).join('과 ')} 점에 앞 상자를 이어 주세요` : '앞 상자에서 선을 이어 주세요'] : got.errors;
    at[id] = { cols: got.cols, errors, from, ready: !errors.length && Object.values(from).every(f => at[f]?.ready) };
    order.push(id);
  };
  doc.nodes.forEach(n => visit(n.id));
  const plainName = (t) => String(t || '').toLowerCase().replace(/^public\./, ''), read = new Set(doc.nodes.filter(n => n.kind === 'table').map(n => plainName(n.conf.table)));
  for (const n of doc.nodes) {                               // 원본을 지우거나 덮어쓰는 파이프라인은 코드로 만들지 않는다
    if (n.kind === 'save' && n.conf.table && read.has(plainName(n.conf.table))) { at[n.id].errors.push(`${n.conf.table}은(는) 읽어 오는 원본 표예요. 원본이 지워질 수 있으니 다른 이름의 표에 저장해 주세요`); at[n.id].ready = false; }
  }
  const taken = new Set();
  for (const n of doc.nodes) {                               // 한 표에 두 번 저장하면 뒤의 것이 앞의 것을 지운다
    const t = n.kind === 'save' && n.conf.table?.toLowerCase();
    if (t && taken.has(t)) { at[n.id].errors.push(`${n.conf.table} 표에 저장하는 상자가 또 있어요. 하나로 모아 주세요`); at[n.id].ready = false; }
    if (t) taken.add(t);
  }
  return { order, at };
}

/** 상자에 보이는 한 줄 */
export function brief(n) {
  const c = n.conf || {}, more = (l, f) => l.slice(0, 2).map(f).join(', ') + (l.length > 2 ? ` 외 ${l.length - 2}` : '');
  switch (n.kind) {
    case 'table': return c.table ? `${c.table}${c.day ? ' · 하루치' : ''}` : '';
    case 'csv': return c.columns?.length ? c.path : '';
    case 'api': return (c.url || '').replace(/^https?:\/\//, '').split(/[/?]/)[0];
    case 'filter': return more(c.rules || [], r => `${r.col} ${r.op === 'in' ? '중' : r.op === 'null' ? '비어 있음' : r.op === 'notnull' ? '있음' : r.op}${['null', 'notnull'].includes(r.op) ? '' : ` ${r.value ?? ''}`}`);
    case 'derive': return more(c.items || [], d => (d.op in UNITS ? `${d.as} = ${d.a}의 ${UNITS[d.op]}` : `${d.as} = ${d.a} ${d.op} ${d.b ?? ''}`));
    case 'join': return c.leftKey ? `${c.leftKey} = ${c.rightKey}` : '';
    case 'group': return c.keys?.length ? `${more(c.keys, k => (k.by ? k.as : k.col))}별 ${more(c.aggs || [], g => g.as)}` : '';
    case 'dedupe': return more(c.keys || [], k => k);
    case 'fill': return more(c.items || [], f => `${f.col} → ${f.value ?? ''}`);
    case 'check': return more(c.rules || [], r => (r.test === 'rows' ? `${r.value}줄 이상` : `${r.col} ${{ notnull: '안 비었나', unique: '안 겹치나', min: `≥ ${r.value ?? ''}`, max: `≤ ${r.value ?? ''}`, in: '정한 값인가' }[r.test] || ''}`));
    case 'select': return c.items?.length ? `${c.items.length}칸` : '';
    case 'save': return c.table ? `${c.table} · ${SAVES[c.mode] || ''}` : '';
    default: return '';
  }
}

// ── 고치기 ───────────────────────────────────────────────────

const freshId = (nodes) => { let i = nodes.length + 1; while (nodes.some(n => n.id === `n${i}`)) i++; return `n${i}`; };
const START = { table: { table: '', columns: [], day: '' }, csv: { path: 'data/', columns: [], day: '' }, api: { url: 'https://', path: '', auth: 'none', authName: '', columns: [], day: '' }, filter: { rules: [] }, derive: { items: [] }, join: { how: 'left', leftKey: '', rightKey: '' }, group: { keys: [], aggs: [] }, dedupe: { keys: [], latest: '' }, fill: { items: [] }, check: { rules: [] }, select: { items: [] }, save: { table: '', mode: 'day', day: '', keys: [] } };

/** 이 상자의 뒤(또는 앞)에 있는 모든 상자 */
function reach(doc, id, back = false) {
  const out = new Set(), go = (x) => doc.edges.filter(e => (back ? e.to : e.from) === x).forEach(e => { const n = back ? e.from : e.to; if (!out.has(n)) { out.add(n); go(n); } });
  go(id);
  return out;
}
/** 하루치만 읽어 와서 표를 통째로 갈면 지난 날이 사라진다 */
export function wipesPast(doc, id) {
  const n = doc.nodes.find(x => x.id === id);
  if (n?.kind !== 'save' || n.conf.mode !== 'all') return false;
  const before = reach(doc, id, true);
  return doc.nodes.some(x => before.has(x.id) && readsDay(x));
}

/** 상자 넣기. after가 있으면 그 상자 뒤에 이어서. 뒤에 이미 하나가 이어져 있으면 그 사이에 끼운다 */
export function addNode(doc, kind, at, after = '') {
  const id = freshId(doc.nodes), prev = doc.nodes.find(n => n.id === after), port = KINDS[kind].inputs[0];
  const node = { id, kind, name: '', x: Math.round(at.x), y: Math.round(at.y), conf: structuredClone(START[kind]) };
  const next = { ...doc, nodes: [...doc.nodes, node] }, out = doc.edges.filter(e => e.from === after);
  if (prev && port === 'in' && kind !== 'save' && out.length === 1) {
    const later = reach(doc, after), room = Math.min(...[...later].map(x => doc.nodes.find(n => n.id === x).x)) - prev.x < 600;
    node.x = prev.x + 310; node.y = prev.y;
    return { id, doc: { ...next, nodes: next.nodes.map(n => (room && later.has(n.id) ? { ...n, x: n.x + 310 } : n)), edges: [...doc.edges.map(e => (e === out[0] ? { ...e, from: id } : e)), { from: after, to: id, port }] } };
  }
  return { id, doc: prev && port && prev.kind !== 'save' ? link(next, after, id, port).doc : next };
}
export const setNode = (doc, id, change) => ({ ...doc, nodes: doc.nodes.map(n => (n.id === id ? { ...n, ...change } : n)) });
export const setConf = (doc, id, change) => ({ ...doc, nodes: doc.nodes.map(n => (n.id === id ? { ...n, conf: { ...n.conf, ...change } } : n)) });
export const moveNodes = (doc, spots) => ({ ...doc, nodes: doc.nodes.map(n => (spots[n.id] ? { ...n, ...spots[n.id] } : n)) });
export const cut = (doc, to, port) => ({ ...doc, edges: doc.edges.filter(e => !(e.to === to && e.port === port)) });

/** 왼쪽에서 오른쪽으로 다시 늘어놓기 */
export function arrange(doc) {
  const { order, at } = shape(doc), col = {}, rows = [], y = {};
  for (const id of order) { const from = Object.values(at[id].from).filter(f => col[f] !== undefined); col[id] = from.length ? Math.max(...from.map(f => col[f])) + 1 : 0; }
  for (const id of [...order].reverse()) {                   // 읽는 상자는 처음 쓰이는 곳 바로 앞으로
    const to = doc.edges.filter(e => e.from === id).map(e => col[e.to]);
    if (!Object.keys(at[id].from).length && to.length) col[id] = Math.min(...to) - 1;
  }
  order.forEach(id => (rows[col[id]] ||= []).push(id));
  rows.forEach(ids => {
    const want = (id) => { const f = Object.values(at[id].from).map(x => y[x]).filter(v => v !== undefined); return f.length ? Math.min(...f) : Infinity; };
    let next = 0;
    ids.map((id, i) => [id, want(id), i]).sort((a, b) => a[1] - b[1] || a[2] - b[2]).forEach(([id, w]) => { y[id] = Math.max(next, w === Infinity ? next : w); next = y[id] + 170; });
  });
  return moveNodes(doc, Object.fromEntries(order.map(id => [id, { x: col[id] * 310, y: y[id] }])));
}

/** 이미 있는 선 사이에 상자를 끼운다 (점검의 “고치기”가 쓴다) */
export function wedge(doc, to, port, kind, conf, name) {
  const e = doc.edges.find(x => x.to === to && x.port === port), b = doc.nodes.find(n => n.id === to);
  if (!e) return doc;
  const id = freshId(doc.nodes), a = doc.nodes.find(n => n.id === e.from), later = new Set([to, ...reach(doc, to)]), room = b.x - a.x >= 600;
  const node = { id, kind, name, x: a.x + 310, y: a.y, conf: { ...structuredClone(START[kind]), ...conf } };
  return { ...doc, nodes: [...doc.nodes.map(n => (!room && later.has(n.id) ? { ...n, x: n.x + 310 } : n)), node], edges: [...doc.edges.filter(x => x !== e), { from: e.from, to: id, port: 'in' }, { from: id, to, port }] };
}
/** 앞이나 뒤에 있는 상자들 */
export const around = (doc, id, back) => { const s = reach(doc, id, back); return doc.nodes.filter(n => s.has(n.id)); };

/** 상자 빼기. 앞뒤가 하나씩이면 서로 이어 준다 */
export function dropNode(doc, id) {
  const before = doc.edges.filter(e => e.to === id), after = doc.edges.filter(e => e.from === id);
  const edges = doc.edges.filter(e => e.from !== id && e.to !== id);
  if (before.length === 1) edges.push(...after.map(e => ({ ...e, from: before[0].from })));
  return { ...doc, nodes: doc.nodes.filter(n => n.id !== id), edges };
}

/** 잇기 → {doc} 또는 {why} */
export function link(doc, from, to, port) {
  const a = doc.nodes.find(n => n.id === from), b = doc.nodes.find(n => n.id === to);
  if (!a || !b || from === to) return { why: '자기 자신에게는 이을 수 없어요.' };
  if (a.kind === 'save') return { why: '저장 뒤에는 이을 수 없어요.' };
  if (!KINDS[b.kind].inputs.length) return { why: `“${KINDS[b.kind].name}”은 맨 앞 상자라서 받을 수 없어요.` };
  const used = new Set(doc.edges.filter(e => e.to === to).map(e => e.port));
  const p = KINDS[b.kind].inputs.includes(port) ? port : KINDS[b.kind].inputs.find(x => !used.has(x)) || KINDS[b.kind].inputs[0];
  const back = (id, seen = new Set()) => id === to || (!seen.has(id) && !!seen.add(id) && doc.edges.filter(e => e.to === id).some(e => back(e.from, seen)));
  if (back(from)) return { why: '이렇게 이으면 선이 돌고 돌아요. 앞으로만 이어 주세요.' };
  return { doc: { ...doc, edges: [...doc.edges.filter(e => !(e.to === to && e.port === p)), { from, to, port: p }] } };
}

/** 처음 해 보는 사람을 위한 예시: 날짜별 매출 */
export function sample(start) {
  const n = (id, kind, name, x, conf, y = 80) => ({ id, kind, name, x, y, conf });
  return {
    nodes: [
      n('n1', 'table', '주문 읽기', 0, { table: 'orders', day: 'ordered_at', columns: [{ name: 'id', kind: 'int' }, { name: 'status', kind: 'text' }, { name: 'total', kind: 'num' }, { name: 'ordered_at', kind: 'time' }] }),
      n('n2', 'filter', '취소한 주문 빼기', 310, { rules: [{ col: 'status', op: '!=', value: 'cancelled' }] }),
      n('n3', 'group', '날짜별 매출', 620, { keys: [{ col: 'ordered_at', by: 'day', as: 'order_date' }], aggs: [{ fn: 'sum', col: 'total', as: 'sales' }, { fn: 'count', col: '', as: 'orders' }] }),
      n('n4', 'save', '매출 표에 저장', 930, { table: 'daily_sales', mode: 'day', day: 'order_date', keys: [] }),
    ],
    edges: [{ from: 'n1', to: 'n2', port: 'in' }, { from: 'n2', to: 'n3', port: 'in' }, { from: 'n3', to: 'n4', port: 'in' }],
    schedule: { every: 'day', at: '06:00', start },
  };
}
export const blank = (start) => ({ nodes: [], edges: [], schedule: { every: 'day', at: '06:00', start } });
