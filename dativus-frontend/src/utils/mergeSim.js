// ClickHouse에 넣고 합쳐지는 모습: 넣을 때마다 조각이 하나 생기고, 합쳐질 때에만 겹친 줄이 하나가 된다 (순수 함수)
export const MERGE = { engine: 'replacing', version: true, key: 'id', by: 'made' };
export const ENGINES = { plain: 'MergeTree (그냥 쌓기)', replacing: 'ReplacingMergeTree (새것만 남기기)', summing: 'SummingMergeTree (더해 두기)' };
export const ACTS = { load: '하루치 넣기', again: '같은 날 다시 넣기', cancel: '주문 하나 취소', late: '옛 값이 늦게 도착', merge: '합쳐지기' };
const DAY = (n) => `2026-12-${String(n).padStart(2, '0')}`;
/** 한 일들(ACTS의 이름) → 넣은 묶음들 [{act, rows: [{id, status, amount, made, changed}]}] */
export function insertsOf(acts) {
  const out = [], now = new Map(); let day = 0, tick = 0;
  const batch = (n) => Array.from({ length: 3 }, (_, i) => ({ id: n * 10 + i + 1, status: 'paid', amount: 1000 * ((n * 3 + i * 5) % 9 + 1), made: DAY(28 + n), changed: 1 }));
  for (const a of acts) {
    tick++; if (a === 'merge') { out.push({ act: a }); continue; }
    if (a === 'load') { day++; const rows = batch(day); rows.forEach(r => now.set(r.id, r)); out.push({ act: a, rows }); continue; } if (!day) continue;
    if (a === 'again') out.push({ act: a, rows: batch(day) });
    else { const first = [...now.values()].find(r => r.status === 'paid') || now.get(day * 10 + 1); if (a === 'cancel') { const r = { ...first, status: 'cancelled', amount: 0, changed: first.changed + tick }; now.set(r.id, r); out.push({ act: a, rows: [r] }); } else { const old = [...now.values()].find(r => r.status === 'cancelled') || first; out.push({ act: a, rows: [{ ...old, status: 'paid', amount: batch(Math.floor((old.id - 1) / 10)).find(r => r.id === old.id).amount, changed: 1 }] }); } }
  }
  return { list: out, truth: [...now.values()] };
}
/** made가 12월 28일부터라 30·31일을 지나면 다음 달로 넘어간다 */
export const realDay = (d) => { const n = Number(d.slice(8)); return n <= 31 ? d : `2027-01-${String(n - 31).padStart(2, '0')}`; };
const partOf = (r, by) => (by === 'made' ? realDay(r.made).slice(0, 7) : by === 'status' ? r.status : ''), keyOf = (r, key) => (key === 'id' ? `${r.id}` : `${r.id}|${r.status}`);
const squash = (rows, cfg) => {
  if (cfg.engine === 'plain') return rows; const at = new Map();
  for (const r of rows) { const k = keyOf(r, cfg.key), was = at.get(k); if (!was) at.set(k, { ...r }); else if (cfg.engine === 'summing') at.set(k, { ...was, amount: was.amount + r.amount }); else if (!cfg.version || r.changed >= was.changed) at.set(k, { ...r }); }
  return [...at.values()].filter(r => cfg.engine !== 'summing' || r.amount !== 0);
};
const sorted = (rows, cfg) => [...rows].sort((a, b) => a.id - b.id || (cfg.key === 'id' ? 0 : a.status < b.status ? -1 : a.status > b.status ? 1 : 0));
export function runMerge(input, acts) {
  const cfg = { ...MERGE, ...input }, { list, truth } = insertsOf(acts); let parts = [];
  for (const s of list) {
    if (s.act === 'merge') { const by = new Map(); for (const p of parts) by.set(p.part, [...(by.get(p.part) || []), p]); parts = [...by].map(([part, l]) => ({ part, from: l.length > 1 ? '합쳐진 조각' : l[0].from, rows: sorted(squash(l.flatMap(p => p.rows), cfg), cfg) })).filter(p => p.rows.length); continue; }
    const by = new Map(); for (const r of s.rows) { const k = partOf(r, cfg.by); by.set(k, [...(by.get(k) || []), r]); }
    for (const [part, rows] of by) { const left = sorted(squash(rows, cfg), cfg); if (left.length) parts.push({ part, from: ACTS[s.act], rows: left }); }      // 한 번에 넣은 것끼리는 넣을 때 합쳐진다. 더해서 0만 남으면 조각도 없다
  }
  const all = parts.flatMap(p => p.rows), look = (rows) => ({ n: rows.length, sum: rows.reduce((a, r) => a + r.amount, 0) }), final = look(squash(all, { ...cfg, by: '' }));
  const best = new Map(); for (const r of all) { const w = best.get(r.id); if (!w || r.changed > w.changed) best.set(r.id, r); }
  return { cfg, parts: parts.sort((a, b) => (a.part < b.part ? -1 : a.part > b.part ? 1 : 0)), truth: look(truth), plain: look(all), final, unsure: cfg.engine === 'replacing' && !cfg.version && cfg.by === 'status' && parts.length > 1, best: look([...best.values()]) };
}
export function reviewMerge(input) {
  const c = { ...MERGE, ...input }, out = [], say = (level, what, why, fix, doing) => out.push({ level, what, why, fix, doing });
  if (c.engine === 'plain') say('위험', '다시 넣으면 그대로 두 번 쌓여요', 'MergeTree는 기본 키가 같아도 막지 않아요. 일반 DB의 PRIMARY KEY와 달라요. 바뀌지 않는 기록을 한 번씩만 넣을 때만 써요.', { engine: 'replacing' }, '새것만 남기는 엔진으로');
  if (c.engine === 'summing') say('위험', '주문처럼 바뀌는 줄에는 맞지 않아요', '같은 번호를 더해 버려서, 다시 넣으면 금액이 두 배가 돼요. 날짜별 합계처럼 더할 것만 담는 표에 써요.', { engine: 'replacing' }, '새것만 남기는 엔진으로');
  if (c.engine !== 'plain' && c.key === 'both') say('위험', '바뀌는 상태가 정렬 키에 들어 있어요', '상태가 바뀐 줄은 “다른 줄”이 돼서 영원히 합쳐지지 않아요. 결제와 취소가 둘 다 남아요.', { key: 'id' }, '번호만 키로');
  if (c.by === 'status') say('위험', '바뀌는 값으로 폴더를 나눴어요', '폴더가 다르면 합쳐지지 않아요. 취소된 주문이 결제 폴더에도 남아요. FINAL은 폴더를 건너서도 하나로 보여 주지만, 디스크에는 늘 둘 다 있어요.', { by: 'made' }, '만든 달로 나누기');
  if (c.engine === 'replacing' && !c.version) say('위험', '나중에 “넣은” 것이 남아요', '늦게 도착한 옛 값이 새 값을 덮어요. 하루치를 다시 넣어도 취소가 결제로 되돌아가요. 바뀐 때를 버전으로 주면 늘 더 새것이 남아요.', { version: true }, '바뀐 때를 버전으로');
  return out;
}
