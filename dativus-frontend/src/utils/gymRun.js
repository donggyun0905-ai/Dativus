// 연습장의 데이터베이스(PGlite: 브라우저 안의 진짜 PostgreSQL)에서 돌리기. 화면에서는 gymWorker.js가, 시험에서는 node가 부른다.
// 자료는 두 벌이다: 보이는 shown, 채점 때만 쓰는 hidden.
import { compare, plain, refuse } from './gymGrade.js';
import { fillErd } from './gymErd.js';
import { SEEDS, shopSql } from './gymData.js';

export const SHOWN = 200;
const raw = (v) => v, AS_TEXT = { rowMode: 'array', parsers: Object.fromEntries([1082, 1083, 1114, 1184, 1186, 1266, 114, 3802].map(oid => [oid, raw])) };     // 날짜를 Date로 바꾸면 시간대만큼 밀린다

const EXPLAIN = {
  '42601': '문법이 맞지 않아요. 쉼표나 괄호, 낱말의 차례를 살펴보세요.', '42P01': '그런 표가 없어요. 오른쪽에서 표 이름을 확인해 보세요.', '42703': '그런 칸이 없어요. 칸 이름과, 그 칸이 있는 표를 FROM에 적었는지 보세요. 글자는 큰따옴표가 아니라 작은따옴표로 감싸요.',
  '42803': '묶지 않은 칸을 그냥 뽑았거나, WHERE에 집계(COUNT·SUM)를 썼어요. 그 칸을 GROUP BY에 넣거나 집계로 감싸고, 집계의 조건은 HAVING에 적어요.', '42702': '두 표에 같은 이름의 칸이 있어요. 표의 별명을 앞에 붙여요 (예: o.id).', '42P20': '창 함수(OVER)는 WHERE·GROUP BY에 바로 쓸 수 없어요. 안쪽에서 먼저 만들고 바깥에서 걸러요.',
  '42883': '그런 함수가 없거나, 종류가 다른 값을 견줬어요 (예: 글자와 숫자).', '22012': '0으로 나누었어요. NULLIF(나눌 값, 0)으로 막을 수 있어요.', '22P02': '글자를 숫자나 날짜로 바꿀 수 없어요.', '22007': '날짜의 모양이 맞지 않아요 (예: 2026-11-01).', '22008': '없는 날짜예요.', '21000': '한 값이 나와야 하는 자리에 여러 줄이 나왔어요. IN을 쓰거나 한 줄로 줄여요.',
  '23505': '겹치면 안 되는 값이 이미 있어요 (기본 키나 UNIQUE).', '23503': '이어진 표에 없는 값이거나, 다른 표가 아직 가리키는 줄이에요 (외래 키).', '23502': '비워 둘 수 없는 칸이 비었어요 (NOT NULL).', '23514': '정해 둔 규칙(CHECK)에 맞지 않는 값이에요.',
};

/** 오류를 우리말로. 원래 글도 함께 준다 (실무에서는 그 글을 읽게 된다) */
export function told(e, sql) {
  const at = Number(e.position) || 0, line = at ? sql.slice(0, at - 1).split('\n').length : 0;
  return { say: EXPLAIN[e.code] || '돌리지 못했어요.', raw: e.message || String(e), hint: e.hint || '', line };
}

/** 돌리고 늘 되돌린다. → {cols, rows, changed} */
export async function runOn(db, set, sql) {
  await db.exec('BEGIN');
  try {
    await db.exec(`SET LOCAL search_path TO ${set}, public`);
    const all = await db.exec(sql, AS_TEXT), last = all.filter(r => r.fields?.length).at(-1);
    return { cols: last?.fields.map(f => f.name) || [], rows: last?.rows || [], none: !last, changed: all.reduce((n, r) => n + (r.fields?.length ? 0 : r.affectedRows || 0), 0) };
  } finally { await db.exec('ROLLBACK'); }
}

const forView = (r) => ({ cols: r.cols, rows: r.rows.slice(0, SHOWN).map(row => row.map(v => (v === null ? null : typeof v === 'object' ? JSON.stringify(v) : typeof v === 'number' ? v : typeof v === 'bigint' ? String(v) : v === true || v === false ? v : /^\d{4}-\d\d-\d\d /.test(v) ? plain(v) : v))), count: r.rows.length, none: r.none, changed: r.changed });

/** 돌리기. 틀려도 던지지 않고 {error} */
export async function tryRun(db, sql) {
  const no = refuse(sql);
  if (no) return { error: { say: no, raw: '', hint: '', line: 0 } };
  try { return { result: forView(await runOn(db, 'shown', sql)) }; } catch (e) { return { error: told(e, sql) }; }
}

/** 준비(표 만들기·채우기)를 한 뒤 여러 물음에 답하고 모두 되돌린다. → {results: [결과]} 또는 {error}. steps: [SQL] 또는 {ask: SQL, soft?: 틀려도 이어서} */
export async function tryMany(db, steps) {
  const results = [];
  await db.exec('BEGIN');
  try {
    await db.exec('SET LOCAL search_path TO shown, public');
    for (const s of steps) {
      const sql = typeof s === 'string' ? s : s.ask;
      if (s.soft) await db.exec('SAVEPOINT soft');
      try { const all = await db.exec(sql, AS_TEXT); if (typeof s !== 'string') { const last = all.filter(r => r.fields?.length).at(-1); results.push({ cols: last.fields.map(f => f.name), rows: last.rows, count: last.rows.length }); } } catch (e) { if (!s.soft) return { error: told(e, sql), sql }; await db.exec('ROLLBACK TO soft'); results.push({ cols: ['value', 'ok', 'said'], rows: [[null, false, `검사를 돌리지 못했어요: ${e.message}`]], count: 1 }); }
    }
    return { results: results.map(forView) };
  } finally { await db.exec('ROLLBACK'); }
}

/** 채점. problem = {answer, cols, ordered} */
export async function grade(db, sql, problem) {
  const no = refuse(sql);
  if (no) return { error: { say: no, raw: '', hint: '', line: 0 } };
  let mine;
  try { mine = await runOn(db, 'shown', sql); } catch (e) { return { error: told(e, sql) }; }
  const result = forView(mine);
  if (mine.none) return { result, verdict: { ok: false, why: '뽑은 결과가 없어요. SELECT로 답을 뽑아 주세요.' } };
  const named = (want) => ({ ...want, cols: problem.cols }), first = compare(mine, named(await runOn(db, 'shown', problem.answer)), problem.ordered);
  if (!first.ok) return { result, verdict: first };
  let other;
  try { other = compare(await runOn(db, 'hidden', sql), named(await runOn(db, 'hidden', problem.answer)), problem.ordered); } catch (e) { other = { ok: false, why: told(e, sql).say }; }
  return { result, verdict: other.ok ? { ok: true } : { ok: false, why: `지금 보이는 자료에서는 맞지만, 다른 자료로 돌려 보니 틀렸어요. ${other.why}` } };
}

const sets = async (db, fill) => {
  await db.exec("SET TIME ZONE 'Asia/Seoul'");
  let out;
  for (const [i, set] of ['shown', 'hidden'].entries()) { await db.exec(`CREATE SCHEMA ${set}; SET search_path TO ${set}, public`); const r = await fill(SEEDS[i]); if (!i) out = r; }
  await db.exec('SET search_path TO shown, public');
  return out;
};
export const openShop = (db) => sets(db, async (seed) => { await db.exec(shopSql(seed)); return { missed: [], loose: [] }; });
/** 내 ERD. missed: 만들지 못한 표나 채우지 못한 표 [{table, why}] */
export const openErd = (db, ddl, today) => sets(db, (seed) => fillErd(db, ddl, seed, today));
