import { layoutErd } from './erdLayout.js';

export const NODE_W = 250, NODE_HEAD = 38, NODE_ROW = 26;
const SCALE_X = 1.42, SCALE_Y = 1.3;
export const spotKey = (name) => name.toLowerCase();

/** 저장된 자리가 있는 표는 그대로, 새 표는 겹치지 않는 빈 자리에 */
export function placeTables(model, spots) {
  const out = {}, fresh = [];
  for (const t of model.tables) {
    const p = spots[spotKey(t.name)];
    if (p) out[t.name] = p; else fresh.push(t);
  }
  if (!fresh.length) return out;
  if (fresh.length === model.tables.length) return arrange(model);
  const size = (t) => NODE_HEAD + t.columns.length * NODE_ROW + 40;
  for (const t of fresh) {
    // 이어진 표의 오른쪽, 아니면 맨 아래 줄
    const mate = model.relations.filter(r => r.from === t.name || r.to === t.name).map(r => out[r.from === t.name ? r.to : r.from]).find(Boolean);
    const all = model.tables.filter(x => out[x.name]);
    let x = mate ? mate.x + NODE_W + 90 : Math.min(...all.map(a => out[a.name].x)), y = mate ? mate.y : Math.max(...all.map(a => out[a.name].y + size(a))) + 30;
    const hits = () => all.find(a => { const p = out[a.name]; return x < p.x + NODE_W + 20 && x + NODE_W + 20 > p.x && y < p.y + size(a) && y + size(t) > p.y; });
    for (let guard = 0, h = hits(); h && guard < 300; guard++, h = hits()) y = out[h.name].y + size(h) + 10;
    out[t.name] = { x, y };
  }
  return out;
}

/** 전부 새로 늘어놓기 */
export function arrange(model) {
  const { boxes } = layoutErd(model.tables, model.relations);
  const top = Math.min(...Object.values(boxes).map(b => b.y), Infinity);
  return Object.fromEntries(Object.entries(boxes).map(([n, b]) => [n, { x: Math.round(b.x * SCALE_X), y: Math.round((b.y - top) * SCALE_Y) }]));
}
