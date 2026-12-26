// 파이프라인끼리의 흐름 (순수 함수): 한쪽이 채운 표를 다른 쪽이 읽으면 이어진 것이다.
// items: [{id, title, reads: [표], saves: [표], schedule}]
const key = (t) => t.toLowerCase().replace(/^public\./, ''), minutes = (s) => { const [h, m] = String(s?.at || '06:00').split(':').map(Number); return h * 60 + m; };
const clock = (n) => `${String(Math.floor(n / 60) % 24).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;

/** 이 파이프라인이 읽는 표 가운데 다른 파이프라인이 채우는 것: [{table, by: [파이프라인]}] */
export const feeders = (items, me) => me.reads.map(t => ({ table: t, by: items.filter(x => x.id !== me.id && x.saves.some(s => key(s) === key(t))) })).filter(x => x.by.length);
export const readers = (items, me) => items.filter(x => x.id !== me.id && x.reads.some(t => me.saves.some(s => key(s) === key(t))));

/** → {links: [{from, to, tables}], levels: [[id]], issues: [{level, ids, what, when, fix?: {id, schedule}, doing}]} */
export function flowOf(items) {
  const links = items.flatMap(to => { const by = new Map(); for (const f of feeders(items, to)) for (const b of f.by) by.set(b.id, [...(by.get(b.id) || []), f.table]); return [...by].map(([from, tables]) => ({ from, to: to.id, tables })); });
  const at = new Map(items.map(x => [x.id, x])), depth = new Map(), loop = new Set(), walk = (id, path) => { if (path.includes(id)) { path.slice(path.indexOf(id)).forEach(x => loop.add(x)); return 0; } if (depth.has(id)) return depth.get(id); const d = Math.max(-1, ...links.filter(l => l.to === id).map(l => walk(l.from, [...path, id]))) + 1; if (!loop.has(id)) depth.set(id, d); return d; };
  items.forEach(x => walk(x.id, []));
  const levels = []; for (const x of items) (levels[loop.has(x.id) ? 0 : depth.get(x.id) || 0] ||= []).push(x.id);
  const issues = [], say = (level, ids, what, when, fix, doing) => issues.push({ level, ids, what, when, ...(fix ? { fix, doing } : {}) });
  if (loop.size) say('위험', [...loop], '파이프라인이 서로 물고 있어요', `${[...loop].map(i => `“${at.get(i).title}”`).join(' → ')}. 어느 것도 먼저 돌 수 없어서, 늘 하루 묵은 숫자를 읽게 돼요. 한쪽이 읽는 표를 원본으로 바꿔 끊어 주세요.`);
  const writers = new Map(); for (const x of items) for (const t of x.saves) writers.set(key(t), [...(writers.get(key(t)) || []), x]);
  for (const [t, l] of writers) if (l.length > 1) say('위험', l.map(x => x.id), `${t} 표를 ${l.length}개가 함께 채워요`, `${l.map(x => `“${x.title}”`).join(', ')}가 서로의 결과를 지우거나 두 번 쌓을 수 있어요. 한 표는 한 파이프라인만 채우게 하세요.`);
  for (const l of links) {
    if (loop.has(l.from) && loop.has(l.to)) continue;
    const a = at.get(l.from), b = at.get(l.to), A = a.schedule?.every, B = b.schedule?.every, waits = (b.schedule?.wait || []).map(key), after = { id: b.id, schedule: { ...b.schedule, every: 'after', wait: feeders(items, b).map(f => f.table) } }, doing = '앞의 것이 끝나면 바로 돌게 해요', t = l.tables.join(', ');
    if (B === 'after') { if (l.tables.some(x => !waits.includes(key(x)))) say('주의', [a.id, b.id], `“${b.title}”이 ${t}을(를) 기다리지 않아요`, `다른 표만 기다리고 있어서, ${t}이 아직 어제 것일 때 돌 수 있어요.`, after, '함께 기다리게 해요'); continue; }
    if (B === 'none') continue;
    if (A === 'none') { say('주의', [a.id, b.id], `“${a.title}”은 저절로 돌지 않아요`, `그런데 “${b.title}”은 예약대로 돌면서 ${t}을(를) 읽어요. 직접 돌리는 것을 잊으면 묵은 숫자가 말없이 나가요.`); continue; }
    if (A === 'week' && B === 'day') { say('주의', [a.id, b.id], `일주일에 한 번 채우는 표를 날마다 읽어요`, `“${a.title}”은 월요일에만 ${t}을(를) 채워요. 다른 날의 “${b.title}”은 빈 하루치를 읽어요.`, after, doing); continue; }
    if (A === 'after') { say('주의', [a.id, b.id], `“${a.title}”이 언제 끝날지 정해져 있지 않아요`, `앞의 것을 기다렸다가 도는데, “${b.title}”은 ${b.schedule?.at || '06:00'}에 그냥 돌아요. 앞이 늦는 날에는 어제 것을 읽어요.`, after, doing); continue; }
    const gap = minutes(b.schedule) - minutes(a.schedule);
    if (gap <= 0) say('위험', [a.id, b.id], '채우기 전에 읽어요', `“${b.title}”(${clock(minutes(b.schedule))})이 “${a.title}”(${clock(minutes(a.schedule))})보다 먼저이거나 같이 돌아요. ${t}에 오늘 것이 없어서 결과가 비거나 하루 늦어요. 오류는 나지 않아요.`, after, doing);
    else say('제안', [a.id, b.id], `${gap}분 뒤에 도는 것으로 순서를 지키고 있어요`, `“${a.title}”이 ${gap}분 넘게 걸리거나 실패해서 다시 도는 날에는, “${b.title}”이 덜 채워진 ${t}을(를) 읽어요.`, after, doing);
  }
  const rank = { 위험: 0, 주의: 1, 제안: 2 };
  return { links, levels: levels.filter(Boolean), issues: issues.sort((x, y) => rank[x.level] - rank[y.level]) };
}
