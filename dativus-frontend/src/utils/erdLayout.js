// ERD 자리 잡기 (순수 함수). 가리켜지는 테이블(부모)이 왼쪽, 가리키는 테이블(자식)이 오른쪽.
export const BOX_W = 210, HEAD_H = 34, ROW_H = 21, GAP_X = 78, GAP_Y = 26, PAD = 20;
const LANE = 9;
const PER_COLUMN = 6;   // 표가 아주 많으면 더 길게 쌓는다: 옆으로만 길면 전체를 볼 때 글씨가 너무 작아진다
// 한 줄에 이보다 많으면 옆 줄로 나눈다 (관계 없는 테이블이 많을 때)

export const boxHeight = (t) => HEAD_H + t.columns.length * ROW_H + 8;

function depths(tables, relations) {
  const parents = new Map(tables.map(t => [t.name, []]));
  for (const r of relations) if (r.from !== r.to) parents.get(r.from)?.push(r.to);
  const memo = new Map();
  const depth = (n, path) => {
    if (memo.has(n)) return memo.get(n);
    if (path.has(n)) return 0;                       // 서로 물린 관계
    const d = Math.max(-1, ...(parents.get(n) || []).filter(p => parents.has(p)).map(p => depth(p, new Set([...path, n])))) + 1;
    memo.set(n, d);
    return d;
  };
  tables.forEach(t => depth(t.name, new Set()));
  return { memo, parents };
}

export function layoutErd(tables, relations) {
  const { memo, parents } = depths(tables, relations);
  const layers = [], tall = Math.max(PER_COLUMN, Math.round(Math.sqrt(tables.length * 1.5)));
  for (const t of tables) (layers[memo.get(t.name)] ||= []).push(t);
  const boxes = {};
  let x = PAD, height = 0;
  for (const layer of layers.filter(Boolean)) {
    // 부모가 위에 있는 것부터 놓으면 선이 덜 꼬인다
    const mid = (t) => {
      const ys = (parents.get(t.name) || []).map(p => boxes[p]).filter(Boolean).map(b => b.y + b.h / 2);
      return ys.length ? ys.reduce((a, b) => a + b, 0) / ys.length : 0;
    };
    const sorted = layer.map((t, i) => [t, mid(t), i]).sort((a, b) => a[1] - b[1] || a[2] - b[2]).map(a => a[0]);
    for (let i = 0; i < sorted.length; i += tall) {
      let y = PAD;
      for (const t of sorted.slice(i, i + tall)) {
        boxes[t.name] = { x, y, w: BOX_W, h: boxHeight(t) };
        y += boxHeight(t) + GAP_Y;
      }
      height = Math.max(height, y - GAP_Y + PAD);
      x += BOX_W + GAP_X;
    }
  }
  // 사이에 다른 상자 줄이 있는 선은 상자 뒤로 숨지 않게 맨 위 빈 길로 돌린다. 그만큼 상자를 내린다
  const far = (e) => boxes[e.from] && boxes[e.to] && Math.abs(boxes[e.from].x - boxes[e.to].x) > BOX_W + GAP_X;
  const lanes = relations.filter(far).length * LANE;
  for (const b of Object.values(boxes)) b.y += lanes;
  height += lanes;
  let lane = 0;

  const byName = new Map(tables.map(t => [t.name, t]));
  const rowY = (name, col) => {
    const i = byName.get(name).columns.findIndex(c => c.name === col);
    return boxes[name].y + HEAD_H + Math.max(0, i) * ROW_H + ROW_H / 2 + 3;
  };
  const edges = relations.filter(r => boxes[r.from] && boxes[r.to]).map(r => {
    const a = boxes[r.from], b = boxes[r.to];
    const pk = byName.get(r.to).columns.find(c => c.pk) || byName.get(r.to).columns[0];
    const y1 = rowY(r.from, r.column), y2 = rowY(r.to, pk?.name);
    // 자식이 부모의 오른쪽이면 왼쪽 변에서, 왼쪽이면 오른쪽 변에서 나간다. 같은 줄(자기 자신 포함)은 오른쪽으로 돌아간다
    const same = a.x === b.x;
    const out = same ? 1 : a.x > b.x ? -1 : 1, inn = same ? 1 : -out;
    const x1 = out < 0 ? a.x : a.x + a.w, x2 = inn < 0 ? b.x : b.x + b.w;
    if (far(r)) {
      const k = lane++, y = PAD / 2 + k * LANE, bend = 16 + (k % 8) * 5;
      const g1 = x1 + out * bend, g2 = x2 + inn * bend;
      return { ...r, x1, y1, x2, y2, out, inn, path: `M${x1} ${y1} H${g1} V${y} H${g2} V${y2} H${x2}` };
    }
    const c = same ? 46 : Math.max(36, Math.abs(x1 - x2) / 2);
    return { ...r, x1, y1, x2, y2, out, inn, path: `M${x1} ${y1} C${x1 + out * c} ${y1} ${x2 + inn * c} ${y2} ${x2} ${y2}` };
  });
  return { boxes, edges, width: Math.max(0, x - GAP_X + PAD) + (edges.some(e => e.out === e.inn) ? 30 : 0), height };
}

const RANK = { 위험: 0, 주의: 1, 제안: 2 };
/** 문제 표시: { '테이블': {level, text}, '테이블.칸': … }. 테이블에는 그 안에서 가장 무거운 것과 개수를 */
export function issueMarks(issues) {
  const out = {}, count = {};
  const put = (key, f, text) => { if (!out[key] || RANK[f.level] < RANK[out[key].level]) out[key] = { level: f.level, text }; };
  for (const f of issues || []) {
    count[f.table] = (count[f.table] || 0) + 1;
    if (f.column) put(`${f.table}.${f.column}`, f, f.what);
    put(f.table, f, f.what);
  }
  for (const [t, n] of Object.entries(count)) if (n > 1) out[t].text += ` 외 ${n - 1}개`;
  return out;
}
