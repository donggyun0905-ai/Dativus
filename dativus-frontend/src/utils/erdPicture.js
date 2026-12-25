// 그림(PNG)으로 내보내기. 화면을 찍지 않고 같은 모양으로 다시 그려서, 화면 밖의 표까지 선명하게 담는다.
import { getSmoothStepPath, Position } from '@xyflow/react';
import { NODE_HEAD, NODE_ROW, NODE_W, NOTE_H, ROW_NOTE } from './erdPlace';
import { GROUP_COLORS, MEMO_COLORS, MEMO_W, groupOf } from './erdTidy';

const PAD = 40, MAX_SIDE = 12000, MAX_AREA = 60e6;
const rowH = (c, notes) => NODE_ROW + (notes && c.note ? ROW_NOTE : 0);

export async function toPng({ model, spots, extra, notes, title }) {
  const family = getComputedStyle(document.querySelector('.ed-page') || document.body).fontFamily, font = (px, w = 400) => `${w} ${px}px ${family}`;
  const canvas = document.createElement('canvas'), g = canvas.getContext('2d');
  const cut = (text, width) => { if (g.measureText(text).width <= width) return text; let n = text.length; while (n && g.measureText(`${text.slice(0, n)}…`).width > width) n--; return `${text.slice(0, n)}…`; };
  const wrap = (text, width) => text.split('\n').flatMap(line => { const out = []; let cur = ''; for (const ch of line) { if (cur && g.measureText(cur + ch).width > width) { const sp = cur.lastIndexOf(' '); if (sp > 0 && ch !== ' ') { out.push(cur.slice(0, sp)); cur = cur.slice(sp + 1) + ch; } else { out.push(cur); cur = ch === ' ' ? '' : ch; } } else cur += ch; } return [...out, cur]; });

  // ── 자리 ──
  const boxes = Object.fromEntries(model.tables.map(t => {
    const p = spots[t.name], rows = {};
    let y = p.y + NODE_HEAD + (t.note ? NOTE_H : 0);
    for (const c of t.columns) { rows[c.name] = y + rowH(c, notes) / 2; y += rowH(c, notes); }
    return [t.name, { x: p.x, y: p.y, h: y - p.y + 8, rows }];
  }));
  g.font = font(13);
  const memos = extra.memos.filter(m => m.text.trim()).map(m => { const lines = wrap(m.text.trimEnd(), MEMO_W - 20); return { ...m, lines, h: 20 + lines.length * 19.5 + 10 }; });
  const groups = extra.groups.filter(q => model.tables.some(t => groupOf(extra, t.name)?.id === q.id));
  const all = [...Object.values(boxes).map(b => [b.x, b.y, b.x + NODE_W, b.y + b.h]), ...memos.map(m => [m.x, m.y, m.x + MEMO_W, m.y + m.h])];
  if (!all.length) throw new Error('빈 그림');
  const top = 64, x0 = Math.min(...all.map(a => a[0])) - PAD, y0 = Math.min(...all.map(a => a[1])) - PAD - top;
  const w = Math.max(420, Math.max(...all.map(a => a[2])) + PAD - x0), h = Math.max(...all.map(a => a[3])) + PAD - y0;

  const draw = (scale) => {
    canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale);
    g.setTransform(scale, 0, 0, scale, -x0 * scale, -y0 * scale);
    g.fillStyle = '#f6f7fa'; g.fillRect(x0, y0, w, h);
    g.textBaseline = 'middle';
    const say = (text, x, y, f, color, width, align = 'left') => { g.font = f; g.fillStyle = color; g.textAlign = align; g.fillText(width ? cut(text, width) : text, x, y); };
    say(title || 'ERD', x0 + PAD, y0 + 34, font(20, 700), '#1e293b', w - PAD * 2);
    let lx = x0 + PAD;
    for (const q of groups) { g.font = font(12, 600); const tw = g.measureText(q.name).width; if (lx + tw + 30 > x0 + w - PAD) break; g.fillStyle = GROUP_COLORS[q.color]; g.fillRect(lx, y0 + 57, 11, 11); say(q.name, lx + 17, y0 + 63, font(12, 600), '#334155'); lx += tw + 36; }

    // 관계선 (화면과 같은 규칙)
    g.strokeStyle = '#7c8798'; g.lineWidth = 1.4;
    for (const r of model.relations) {
      const a = boxes[r.from], b = boxes[r.to], key = model.tables.find(t => t.name === r.to).columns.find(c => c.pk)?.name;
      const stacked = Math.abs(b.x - a.x) < NODE_W, right = stacked || b.x > a.x, end = stacked || !right;
      const sx = a.x + (right ? NODE_W : 0), sy = a.rows[r.column], tx = b.x + (end ? NODE_W : 0), ty = b.rows[key] ?? b.y + NODE_HEAD / 2;
      const [path] = getSmoothStepPath({ sourceX: sx, sourceY: sy, sourcePosition: right ? Position.Right : Position.Left, targetX: tx, targetY: ty, targetPosition: end ? Position.Right : Position.Left });
      g.stroke(new Path2D(path));
      const s = right ? 1 : -1, e = end ? 1 : -1;
      g.beginPath(); g.moveTo(sx, sy - 6); g.lineTo(sx + 11 * s, sy); g.lineTo(sx, sy + 6); g.moveTo(tx + 6 * e, ty - 6); g.lineTo(tx + 6 * e, ty + 6); g.stroke();
    }

    for (const t of model.tables) {
      const b = boxes[t.name], x = b.x;
      g.beginPath(); g.roundRect(x, b.y, NODE_W, b.h, 9); g.fillStyle = '#fff'; g.fill(); g.strokeStyle = '#c3cad6'; g.lineWidth = 1.5; g.stroke();
      g.beginPath(); g.roundRect(x, b.y, NODE_W, NODE_HEAD, [9, 9, 0, 0]); g.fillStyle = GROUP_COLORS[groupOf(extra, t.name)?.color] || '#312e81'; g.fill();
      say(t.name, x + 12, b.y + NODE_HEAD / 2 + 1, font(13, 700), '#fff', NODE_W - 24);
      if (t.note) { g.fillStyle = '#f1f5f9'; g.fillRect(x + 1, b.y + NODE_HEAD, NODE_W - 2, NOTE_H); say(t.note, x + 12, b.y + NODE_HEAD + NOTE_H / 2, font(11.5), '#475569', NODE_W - 24); }
      for (const c of t.columns) {
        const mid = b.rows[c.name], y = mid - (notes && c.note ? ROW_NOTE / 2 : 0);
        if (c.pk || c.fk) say(c.pk ? '키' : '↗', x + 17, y, font(10, 700), c.pk ? '#b45309' : '#6366f1', 0, 'center');
        const type = (g.font = font(11), cut(c.type, 105)), tw = g.measureText(type).width;
        say(type, x + NODE_W - 12, y, font(11), '#667085', 0, 'right');
        say(c.name, x + 33, y, font(13, c.pk || c.notnull ? 600 : 400), '#1e293b', NODE_W - 33 - 12 - 7 - tw);
        if (notes && c.note) say(c.note, x + 33, y + NODE_ROW / 2 + 6, font(11), '#55607a', NODE_W - 45);
      }
    }
    for (const m of memos) {
      g.save(); g.shadowColor = '#1e293b30'; g.shadowBlur = 8 * scale; g.shadowOffsetY = 2 * scale; g.beginPath(); g.roundRect(m.x, m.y, MEMO_W, m.h, 4); g.fillStyle = MEMO_COLORS[m.color] || MEMO_COLORS[0]; g.fill(); g.restore();
      m.lines.forEach((l, i) => say(l, m.x + 10, m.y + 20 + i * 19.5 + 9, font(13), '#1e293b'));
    }
  };
  // 아주 큰 그림은 브라우저가 못 만든다. 만들어질 때까지 줄인다
  for (let scale = Math.min(2, MAX_SIDE / Math.max(w, h), Math.sqrt(MAX_AREA / (w * h))); scale > 0.1; scale *= 0.6) {
    draw(scale);
    const blob = await new Promise(done => canvas.toBlob(done, 'image/png'));
    if (blob) return blob;
  }
  throw new Error('그림이 너무 커요');
}
