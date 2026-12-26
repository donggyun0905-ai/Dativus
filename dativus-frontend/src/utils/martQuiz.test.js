import test from 'node:test';
import assert from 'node:assert/strict';
import { readDdl } from './ddlRead.js';
import { toModel } from './ddlEdit.js';
import { design, factsOf } from './mart.js';
import { DRAWS, PARTS, QUIZ, gradeDraw, orderOf } from './martQuiz.js';

test('문제의 모양', () => {
  assert.equal(new Set(QUIZ.map(q => q.id)).size, QUIZ.length); assert.equal(QUIZ.length, 20);
  for (const q of QUIZ) { assert.ok(q.options.length === 4 && q.pick >= 0 && q.pick < 4 && q.why.length > 20 && PARTS[q.part], q.id); assert.equal(new Set(q.options).size, 4); assert.ok(!(q.pick in (q.wrong || {})), q.id); }
});
test('정답이 한자리에 몰리지 않는다', () => {
  const at = [0, 0, 0, 0]; for (const q of QUIZ) { const o = orderOf(q); assert.deepEqual([...o].sort(), [0, 1, 2, 3]); at[o.indexOf(q.pick)]++; }
  assert.ok(Math.min(...at) >= 3 && Math.max(...at) <= 7, String(at));
});
for (const t of DRAWS) test(`그리기: ${t.title}`, () => {
  const m = design(t.ddl, factsOf(t.ddl)[0].table), model = (sql) => toModel(readDdl(sql)), good = gradeDraw(t, model(m.ddl), []);
  assert.deepEqual(good.needs.filter(n => !n.ok), []); assert.ok(good.ok);
  assert.match(gradeDraw(t, model(t.ddl), []).why, /fact_/);                                        // 원본을 그대로 내면
  assert.equal(gradeDraw(t, model(m.ddl), [{ level: '위험', table: m.fact.table, what: 'x' }]).ok, false);
  const cut = m.ddl.replace(new RegExp(` REFERENCES ${m.dims[0].table}\\([a-z_]+\\)`), ''); assert.equal(gradeDraw(t, model(cut), []).ok, false);      // 잇지 않으면
});
