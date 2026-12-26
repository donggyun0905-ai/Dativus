import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { grade, openErd, openShop, tryRun } from './gymRun.js';
import { cannot, erdProblems, forGym, readForGym } from './gymErd.js';
import { PROBLEMS } from './gymProblems.js';

const TODAY = '2026-12-26';
const HARD = `-- 차례가 뒤섞이고, 이름에 따옴표가 있고, 스스로를 가리키고, 묶은 키가 있는 ERD
CREATE TABLE shop.enrollments (student_id INT NOT NULL REFERENCES shop.students(id), course_id UUID NOT NULL, term CHAR(6) NOT NULL, grade NUMERIC(2,1), PRIMARY KEY (student_id, course_id), CONSTRAINT c FOREIGN KEY (course_id) REFERENCES shop.courses);
CREATE TYPE mood AS ENUM ('좋음', '보통', '나쁨');
CREATE TABLE shop.students (id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, email VARCHAR(12) UNIQUE NOT NULL, "Full Name" TEXT, feel mood NOT NULL, born DATE, boss_id INT REFERENCES shop.students(id), tags TEXT[], upper_mail TEXT GENERATED ALWAYS AS (upper(email)) STORED);
CREATE TABLE shop.courses (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), title VARCHAR(50) NOT NULL, state VARCHAR(10) NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'closed')), price INTEGER NOT NULL CHECK (price > 0), opened_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE lockers (student_id INT PRIMARY KEY REFERENCES shop.students(id), no SMALLSERIAL UNIQUE, kind TEXT NOT NULL); -- 1:1
CREATE TABLE notes (id BIGSERIAL PRIMARY KEY, writer BIGINT, status TEXT NOT NULL, -- 대기, 완료
  written TIMESTAMP);
ALTER TABLE notes ADD CONSTRAINT w FOREIGN KEY (writer) REFERENCES shop.students(id);
CREATE INDEX ON notes (writer);`;

test('까다로운 ERD도 표와 줄이 다 생기고, 낸 문제의 정답이 맞다', async () => {
  const db = new PGlite(), { missed } = await openErd(db, HARD, TODAY);
  assert.deepEqual(missed, []);
  for (const t of ['students', 'courses', 'enrollments', 'lockers', 'notes']) assert.ok((await tryRun(db, `SELECT * FROM ${t}`)).result.count > 10, t);
  assert.ok((await tryRun(db, 'SELECT DISTINCT status FROM notes')).result.rows.flat().every(v => ['대기', '완료'].includes(v)));
  assert.ok((await tryRun(db, "INSERT INTO notes (status) VALUES ('대기') RETURNING id")).result.count === 1, '번호가 이어진다');
  const list = erdProblems(HARD, missed);
  assert.deepEqual([...new Set(list.map(p => p.id.split(':')[0]))].sort(), ['last', 'month', 'none', 'null', 'split', 'top', 'zero']);
  for (const p of list) { const g = await grade(db, p.answer, p); assert.equal(g.verdict?.ok, true, p.id + JSON.stringify(g.error || g.verdict)); if (p.id !== 'none:enrollments.course_id') assert.ok(g.result.count > 0, p.id + ' 정답이 비었다'); }
  const zero = list.find(p => p.id.startsWith('zero')), bad = await grade(db, zero.answer.replace('LEFT JOIN', 'JOIN'), zero);
  assert.equal(bad.verdict.ok, false);
});
test('실제 프로그램의 ERD에서 걸렸던 것들', async () => {
  const sql = `CREATE SCHEMA hr
  CREATE TABLE staff (id SERIAL PRIMARY KEY, flag CHAR NOT NULL, status CHAR(1) NOT NULL DEFAULT '0', level INT NOT NULL CHECK (level BETWEEN 0 AND 2), photo BYTEA UNIQUE, doc TSVECTOR NOT NULL, ref uuid NOT NULL DEFAULT uuid_generate_v4())
  CREATE TABLE work (id INT PRIMARY KEY, staff_id INT NOT NULL REFERENCES staff(id), start_at TIMESTAMP NOT NULL, end_at TIMESTAMP, CHECK (end_at >= start_at));
CREATE SEQUENCE hr.pay_seq;
CREATE DOMAIN money_t AS NUMERIC(8,2) NOT NULL;
CREATE TABLE hr.pay (id BIGINT PRIMARY KEY DEFAULT nextval('hr.pay_seq'::regclass), amount money_t, staff_id INT REFERENCES hr.staff(id));`;
  const db = new PGlite(), r = await openErd(db, sql, TODAY);
  assert.deepEqual([r.missed, r.loose], [[], []]);
  assert.ok((await tryRun(db, 'SELECT * FROM work')).result.count > 50);
});
test('화면이 놓치던 표: 오라클의 /, 프로시저, # 설명', () => {
  const names = (s) => readForGym(s).tables.map(t => t.name);
  assert.deepEqual(names('CREATE TABLE a (id INT);\nBEGIN x(1); END;\n/\nCREATE TABLE b (id INT);\n/\nCREATE TABLE c (id INT);'), ['a', 'b', 'c']);
  assert.deepEqual(names('CREATE TABLE a (id INT);\nDELIMITER $$\nCREATE PROCEDURE p() BEGIN SELECT 1; END $$\nDELIMITER ;\n# 다음\nCREATE TABLE b (`key` INT, KEY uuid (id));'), ['a', 'b']);
  assert.deepEqual(readForGym('CREATE TABLE b (id INT, KEY uuid (id));').tables[0].columns.length, 1);
});
test('못 넣은 표는 까닭과 함께 말한다', async () => {
  const { missed } = await openErd(new PGlite(), "CREATE TABLE a (id INT PRIMARY KEY, code TEXT NOT NULL CHECK (code ~ '^[A-Z]{3}$'));\nCREATE TABLE b (id INT, x geometry);\nCREATE TABLE c (id INT PRIMARY KEY);", TODAY);
  assert.deepEqual(missed.map(m => m.table).sort(), ['a', 'b']);
  assert.match(missed.find(m => m.table === 'b').why, /geometry/);
});
test('못 여는 ERD', () => {
  assert.match(cannot(''), /표가 없/); assert.match(cannot('CREATE TABLE a (id Int32) ENGINE = MergeTree ORDER BY id;'), /ClickHouse/); assert.match(cannot('CREATE TABLE a (id INT'), /덜 끝/); assert.equal(cannot(HARD), '');
});
test('돌리기: 오류를 풀어 말하고, 바꾼 것은 되돌린다', async () => {
  const db = new PGlite(); await openShop(db);
  const p = PROBLEMS[0], err = async (s) => (await tryRun(db, s)).error;
  assert.equal((await err('SELECT id\nFROM userz')).line, 2);
  assert.match((await err('SELECT city, name, COUNT(*) FROM users GROUP BY city')).say, /GROUP BY/);
  assert.match((await err('SELECT * FROM users WHERE city = "서울"')).say, /작은따옴표/);
  assert.match((await err('SELECT id FROM users WHERE COUNT(*) > 1')).say, /HAVING/);
  assert.equal((await tryRun(db, "UPDATE users SET city = '서울'")).result.changed, 26);
  assert.ok((await tryRun(db, "SELECT DISTINCT city FROM users")).result.count > 1);
  assert.equal((await tryRun(db, 'DROP TABLE reviews; SELECT 1 AS a')).result.rows[0][0], 1);
  assert.equal((await tryRun(db, 'SELECT * FROM reviews')).result.count, 70);
  assert.match((await tryRun(db, 'SELECT ordered_at FROM orders WHERE id = 1')).result.rows[0][0], /^2026-11-30 /);
  assert.equal((await tryRun(db, 'SELECT 1 FROM users a, users b')).result.rows.length, 200);
  const seen = (await tryRun(db, p.answer)).result.rows.map(r => r[0]);
  assert.match((await grade(db, `SELECT id, name FROM users WHERE id IN (${seen})`, p)).verdict.why, /다른 자료로/);       // 보이는 답을 그대로 적은 것
  assert.equal((await grade(db, p.answer, p)).verdict.ok, true);
});
const MYSQL = "CREATE TABLE `Order` (\n  `id` INT(11) UNSIGNED NOT NULL AUTO_INCREMENT COMMENT '번호',\n  user_id BIGINT NOT NULL,\n  state ENUM(\"대기\",'완료') NOT NULL DEFAULT '대기',\n  paid TINYINT(1),\n  at DATETIME DEFAULT CURRENT_TIMESTAMP,\n  PRIMARY KEY (`id`), KEY k (user_id), CONSTRAINT f FOREIGN KEY (user_id) REFERENCES users (id)\n) ENGINE=InnoDB COMMENT='주문';\nCREATE TABLE users (id BIGINT PRIMARY KEY AUTO_INCREMENT, name VARCHAR(20) NOT NULL);";
const ORACLE = "CREATE TABLE train (train_id NUMBER(10) PRIMARY KEY, nm VARCHAR2(20 CHAR) NOT NULL, fee NUMBER(8,2), run_at DATE DEFAULT SYSDATE NOT NULL, stat VARCHAR2(10) NOT NULL);\nCREATE TABLE seat (seat_id NUMBER(19) PRIMARY KEY, train_id NUMBER(10) NOT NULL, memo CLOB);\nALTER TABLE train ADD CONSTRAINT c CHECK (stat IN ('ON','OFF'));\nALTER TABLE seat ADD CONSTRAINT f FOREIGN KEY (train_id) REFERENCES train (train_id);";
for (const [name, source, tables] of [['MySQL', MYSQL, ['"order"', 'users']], ['오라클', ORACLE, ['train', 'seat']]]) test(`${name} ERD는 옮겨서 연다`, async () => {
  const { ddl, from } = forGym(source), db = new PGlite(), { missed, loose } = await openErd(db, ddl, TODAY), list = erdProblems(ddl, missed);
  assert.deepEqual([from, missed, loose, forGym(ddl).from], [name, [], [], '']);
  for (const t of tables) assert.ok((await tryRun(db, `SELECT * FROM ${t}`)).result.count > 10, t);
  for (const k of ['split', 'zero', 'none', 'month']) assert.ok(list.some(p => p.id.startsWith(k)), k);
  for (const p of list) assert.equal((await grade(db, p.answer, p)).verdict?.ok, true, p.id);
});
