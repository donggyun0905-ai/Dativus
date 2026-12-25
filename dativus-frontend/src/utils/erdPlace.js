import { layoutErd } from './erdLayout.js';

export const NODE_W = 250, NODE_HEAD = 38, NODE_ROW = 26;
const SCALE_X = 1.42, SCALE_Y = 1.3;
export const NOTE_H = 20, ROW_NOTE = 16;
/** 그림에서 표가 차지하는 높이. notes: 칸 설명도 보이는가 */
export const sizeOf = (t, notes = true) => NODE_HEAD + (t.note ? NOTE_H : 0) + t.columns.reduce((h, c) => h + NODE_ROW + (notes && c.note ? ROW_NOTE : 0), 0) + 28;
export const spotKey = (name) => name.toLowerCase();

/** 저장된 자리가 있는 표는 그대로, 새 표는 겹치지 않는 빈 자리에 */
export function placeTables(model, spots, notes) {
  const out = {}, fresh = [];
  for (const t of model.tables) {
    const p = spots[spotKey(t.name)];
    if (p) out[t.name] = p; else fresh.push(t);
  }
  if (!fresh.length) return out;
  if (fresh.length === model.tables.length) return arrange(model, notes);
  const size = (t) => sizeOf(t, notes) + 12;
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
export function arrange(model, notes) {
  // 설명 때문에 길어진 만큼 빈 칸이 더 있는 셈 친다
  const tall = model.tables.map(t => ({ ...t, columns: [...t.columns, ...Array(Math.ceil((sizeOf(t, notes) - 28 - NODE_HEAD - t.columns.length * NODE_ROW) / NODE_ROW)).fill({ name: '' })] }));
  const { boxes } = layoutErd(tall, model.relations);
  const top = Math.min(...Object.values(boxes).map(b => b.y), Infinity);
  return Object.fromEntries(Object.entries(boxes).map(([n, b]) => [n, { x: Math.round(b.x * SCALE_X), y: Math.round((b.y - top) * SCALE_Y) }]));
}
