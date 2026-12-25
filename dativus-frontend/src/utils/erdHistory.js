// 편집 되돌리기 (순수 함수). 상태 {past, now, next}, now = {sql, spots, extra(메모·묶음)}
const KEEP = 200;
export const start = (now) => ({ past: [], now, next: [], tag: '' });

/** tag가 같고 바로 이어진 고침(글자 하나하나 치기)은 한 번에 되돌려지게 묶는다 */
export function commit(h, now, tag = '') {
  if (now.sql === h.now.sql && now.spots === h.now.spots && now.extra === h.now.extra) return h;
  const join = tag && tag === h.tag && h.past.length;
  return { past: join ? h.past : [...h.past, h.now].slice(-KEEP), now, next: [], tag };
}
export const undo = (h) => (h.past.length ? { past: h.past.slice(0, -1), now: h.past.at(-1), next: [h.now, ...h.next], tag: '' } : h);
export const redo = (h) => (h.next.length ? { past: [...h.past, h.now], now: h.next[0], next: h.next.slice(1), tag: '' } : h);
export const seal = (h) => (h.tag ? { ...h, tag: '' } : h);
