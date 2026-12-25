// 정리에 쓰는 것들: 메모지, 묶음(색+이름), 찾기, 줄 맞추기 (순수 함수).
// SQL에는 넣을 자리가 없어서 extra로 따로 저장한다: {memos: [{id, text, x, y, color}], groups: [{id, name, color}], member: {표(소문자): 묶음 id}}
import { NODE_W, sizeOf, spotKey } from './erdPlace.js';

export const GROUP_COLORS = ['#9f1239', '#9a3412', '#166534', '#155e75', '#1d4ed8', '#6b21a8', '#475569'];
export const GROUP_NAMES = ['빨강', '주황', '초록', '청록', '파랑', '보라', '회색'];
export const MEMO_COLORS = ['#fef3c7', '#dcfce7', '#dbeafe', '#fce7f3'];
export const MEMO_NAMES = ['노랑', '초록', '파랑', '분홍'];
export const MEMO_W = 210, MAX_MEMOS = 100, MAX_GROUPS = 20;

const freshId = (list, head) => { let n = list.length + 1; while (list.some(x => x.id === head + n)) n++; return head + n; };

export function tidy(extra) {
  const e = extra || {};
  return { memos: e.memos || [], groups: e.groups || [], member: e.member || {} };
}

export const addMemo = (x, at) => { const id = freshId(x.memos, 'm'); return { id, extra: { ...x, memos: [...x.memos, { id, text: '', x: Math.round(at.x), y: Math.round(at.y), color: 0 }] } }; };
export const setMemo = (x, id, change) => ({ ...x, memos: x.memos.map(m => (m.id === id ? { ...m, ...change } : m)) });
export const dropMemo = (x, id) => ({ ...x, memos: x.memos.filter(m => m.id !== id) });

export function addGroup(x, tables, name = '') {
  const id = freshId(x.groups, 'g'), used = new Set(x.groups.map(g => g.color)), color = Math.max(0, GROUP_COLORS.findIndex((_, i) => !used.has(i)));
  return { id, extra: putIn({ ...x, groups: [...x.groups, { id, name: name || `묶음 ${x.groups.length + 1}`, color }] }, tables, id) };
}
export const setGroup = (x, id, change) => ({ ...x, groups: x.groups.map(g => (g.id === id ? { ...g, ...change } : g)) });
/** 묶음만 없앤다. 표는 그대로 */
export const dropGroup = (x, id) => ({ ...x, groups: x.groups.filter(g => g.id !== id), member: Object.fromEntries(Object.entries(x.member).filter(([, g]) => g !== id)) });
export const putIn = (x, tables, id) => {
  const keys = new Set(tables.map(spotKey)), rest = Object.fromEntries(Object.entries(x.member).filter(([t]) => !keys.has(t)));
  return { ...x, member: id ? { ...rest, ...Object.fromEntries([...keys].map(k => [k, id])) } : rest };
};
export const groupOf = (x, table) => x.groups.find(g => g.id === x.member[spotKey(table)]);
export const tablesIn = (x, id, model) => model.tables.map(t => t.name).filter(n => x.member[spotKey(n)] === id);
/** 표 이름이 바뀌면 묶음도 따라간다 */
export function renamed(x, from, to) {
  const { [spotKey(from)]: g, ...rest } = x.member;
  return g ? { ...x, member: { ...rest, [spotKey(to)]: g } } : x;
}

/** 표·칸·설명·메모·묶음에서 찾기. 띄어 쓴 말이 모두 든 것만, 이름이 맞는 것부터 */
export function search(model, extra, text, limit = 12) {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const has = (...parts) => { const all = parts.join(' ').toLowerCase(); return words.every(w => all.includes(w)); };
  const rank = (name) => { const n = name.toLowerCase(); return n === words.join(' ') ? 0 : n.startsWith(words[0]) ? 1 : n.includes(words[0]) ? 2 : 3; };
  const out = [];
  for (const g of extra.groups) if (has(g.name)) out.push({ kind: 'group', id: g.id, name: g.name, more: `표 ${tablesIn(extra, g.id, model).length}개`, rank: rank(g.name) });
  for (const t of model.tables) {
    const whole = has(t.name, t.note || '');
    if (whole) out.push({ kind: 'table', table: t.name, name: t.name, more: t.note || `${t.columns.length}칸`, rank: rank(t.name) });
    for (const c of t.columns) if (has(c.name, c.note || '') || (!whole && has(t.name, t.note || '', c.name, c.note || ''))) out.push({ kind: 'column', table: t.name, column: c.name, name: `${t.name}.${c.name}`, more: c.note || c.type, rank: rank(c.name) + 0.5 });
  }
  for (const m of extra.memos) if (has(m.text)) out.push({ kind: 'memo', id: m.id, name: m.text.replace(/\s+/g, ' ').slice(0, 60), more: '메모', rank: 3 });
  return out.map((x, i) => [x, i]).sort((a, b) => a[0].rank - b[0].rank || a[1] - b[1]).slice(0, limit).map(a => a[0]);
}

/** 고른 표를 줄 맞추기. how: left | top | column(세로로 고르게) | row(가로로 고르게) → 옮긴 자리만. 한 줄로 놓을 자리에 다른 표(rest)가 있으면 비켜서 놓는다 */
export function align(tables, spots, how, notes, rest = []) {
  const list = tables.filter(t => spots[t.name]).map(t => ({ name: t.name, ...spots[t.name], h: sizeOf(t, notes) }));
  if (list.length < 2) return {};
  const left = Math.min(...list.map(a => a.x)), top = Math.min(...list.map(a => a.y)), out = {};
  if (how === 'left') list.forEach(a => { out[a.name] = { x: left, y: a.y }; });
  if (how === 'top') list.forEach(a => { out[a.name] = { x: a.x, y: top }; });
  if (how === 'column') { let y = top; [...list].sort((a, b) => a.y - b.y).forEach(a => { out[a.name] = { x: left, y }; y += a.h + 30; }); }
  if (how === 'row') { let x = left; [...list].sort((a, b) => a.x - b.x).forEach(a => { out[a.name] = { x, y: top }; x += NODE_W + 70; }); }
  if (how === 'column' || how === 'row') {
    const others = rest.filter(t => spots[t.name]).map(t => ({ ...spots[t.name], h: sizeOf(t, notes) })), tall = Object.fromEntries(list.map(a => [a.name, a.h]));
    const hit = () => others.find(o => Object.entries(out).some(([n, p]) => p.x < o.x + NODE_W + 20 && p.x + NODE_W + 20 > o.x && p.y < o.y + o.h + 10 && p.y + tall[n] + 10 > o.y));
    for (let guard = 0, o = hit(); o && guard < 400; guard++, o = hit()) {
      const one = Object.values(out)[0], dx = how === 'column' ? o.x + NODE_W + 70 - one.x : 0, dy = how === 'row' ? o.y + o.h + 30 - one.y : 0;
      Object.keys(out).forEach(n => { out[n] = { x: out[n].x + dx, y: out[n].y + dy }; });
    }
  }
  return out;
}
