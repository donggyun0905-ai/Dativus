// 채점: 결과가 같은지 보고, 다르면 무엇이 다른지 말한다 (순수 함수). 결과 = {cols: [이름], rows: [[값 …]]}

const num = (v) => (typeof v === 'number' ? v : typeof v === 'bigint' ? Number(v) : typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : null);
export function plain(v) {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) { const s = v.toISOString().slice(0, 19).replace('T', ' '); return s.endsWith('00:00:00') ? s.slice(0, 10) : s; }
  const n = num(v);
  if (n !== null) return Math.round(n * 1e4) / 1e4;
  return typeof v === 'object' ? JSON.stringify(v) : String(v).replace(/^(\d{4}-\d\d-\d\d)[T ]00:00:00(?:\.0+)?(?:Z|\+00)?$/, '$1');
}
const key = (row) => JSON.stringify(row);

/** 칸의 순서가 달라도 된다. 정답의 칸마다 짝을 찾는다 → 짝지은 자리 [i …] 또는 null */
function match(got, want, inOrder) {
  const W = want.rows.map(r => r.map(plain)), G = got.rows.map(r => r.map(plain)), bag = (list) => (inOrder ? list : [...list].sort()).join('\n');
  const sums = (rows, i) => rows.map(r => key([r[i]])).sort().join('|'), need = want.cols.map((_, i) => sums(W, i)), have = got.cols.map((_, i) => sums(G, i));
  const target = bag(W.map(key));
  const go = (pick) => {
    if (pick.length === need.length) return bag(G.map(r => key(pick.map(i => r[i])))) === target ? pick : null;
    for (let i = 0; i < have.length; i++) if (!pick.includes(i) && have[i] === need[pick.length]) { const done = go([...pick, i]); if (done) return done; }
    return null;
  };
  return go([]);
}

/** → {ok, why, detail} */
export function compare(got, want, ordered = false) {
  if (got.cols.length < want.cols.length) return { ok: false, why: `칸이 ${want.cols.length}개여야 하는데 ${got.cols.length}개예요.` };
  if (match(got, want, ordered)) return got.cols.length > want.cols.length ? { ok: false, why: `값은 맞지만 칸이 ${got.cols.length - want.cols.length}개 더 있어요. 필요한 칸만 뽑아 주세요.` } : { ok: true };
  if (ordered && match(got, want, false)) return { ok: false, why: '값은 모두 맞아요. 순서만 달라요. ORDER BY를 살펴보세요.' };
  const g = got.rows.length, w = want.rows.length;
  if (g > w) return { ok: false, why: `${w}줄이 나와야 하는데 ${g}줄이 나왔어요. ${g % w === 0 || g > w * 1.5 ? '표를 합치면서 줄이 불어났거나, 조건이 빠졌을 수 있어요.' : '걸러야 할 줄이 남아 있어요.'}` };
  if (g < w) return { ok: false, why: `${w}줄이 나와야 하는데 ${g}줄만 나왔어요. ${g ? '빠진 줄이 있어요. 조건이 너무 좁거나, 짝이 없는 줄이 JOIN에서 사라졌을 수 있어요.' : '조건에 맞는 줄이 하나도 없어요.'}` };
  const W = want.rows.map(r => r.map(plain)), G = got.rows.map(r => r.map(plain));
  const off = want.cols.map((_, i) => i).filter(i => !got.cols.some((_, k) => G.map(r => key([r[k]])).sort().join() === W.map(r => key([r[i]])).sort().join()));
  return { ok: false, why: `줄 수는 맞는데 ${off.length ? `“${off.map(i => want.cols[i]).join('”, “')}” 값이` : '짝이'} 달라요. 무엇을 더하고 세는지 다시 보세요.` };
}

/** 여러 문장·쓰기·거래 문장을 미리 거른다. 문제가 없으면 '' */
export function refuse(sql) {
  const bare = sql.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, ' ').replace(/'(?:[^']|'')*'/g, "''");
  if (!bare.trim()) return 'SQL을 적어 주세요.';
  if (bare.split(';').some(one => /^\s*(?:BEGIN|START\s+TRANSACTION|COMMIT|ROLLBACK|END|SAVEPOINT|RELEASE|ABORT|PREPARE\s+TRANSACTION)\b/i.test(one))) return '여기서는 돌린 뒤 늘 처음 자료로 돌아가요. BEGIN이나 COMMIT은 적지 않아도 돼요.';
  return '';
}
