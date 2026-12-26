import test from 'node:test';
import assert from 'node:assert/strict';
import { readDdl, dialectOf } from './ddlRead.js';
import * as d from './ddlEdit.js';
const { toModel, tuckLate, addColumn, setOnDelete } = d;

const SHOP = `-- 우리 가게
-- 회원
CREATE TABLE users (
  id BIGINT PRIMARY KEY,
  email VARCHAR(100) NOT NULL UNIQUE,  -- 로그인에 씀
  name VARCHAR(50) DEFAULT '이름; 없음, (임시)'
);

CREATE TABLE orders (
  id BIGINT PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status VARCHAR(10) DEFAULT 'ready' CHECK (status IN ('ready', 'paid')),
  total DECIMAL(12,2),
  CONSTRAINT ck CHECK (total >= 0),
  UNIQUE (user_id, status)
);
CREATE INDEX ix_status ON orders (status, total) WHERE status = 'ready';
COMMENT ON COLUMN orders.total IS '합계';
INSERT INTO users VALUES (1, 'a@b.c', 'users');
`;
const model = (sql) => d.toModel(readDdl(sql));
const cols = (sql, t) => model(sql).tables.find(x => x.name === t).columns.map(c => c.name);
const col = (sql, t, c) => model(sql).tables.find(x => x.name === t).columns.find(x => x.name === c);

test('읽기', () => {
  const m = model(SHOP);
  assert.deepEqual(m.tables.map(t => t.name), ['users', 'orders']);
  assert.deepEqual(m.relations.map(r => r.id), ['orders.user_id>users']);
  assert.deepEqual(col(SHOP, 'users', 'email'), { name: 'email', type: 'VARCHAR(100)', pk: false, notnull: true, unique: true, fk: '', note: '로그인에 씀', def: '' });
  assert.equal(col(SHOP, 'users', 'name').def, "'이름; 없음, (임시)'");
  assert.deepEqual(m.errors, []);
});

test('덜 쓴 SQL은 오류로 알린다', () => {
  assert.equal(model('CREATE TABLE a (id INT').errors.length > 0, true);
  assert.equal(model("CREATE TABLE a (id INT DEFAULT 'x);").errors.length > 0, true);
  assert.deepEqual(model('').errors, []);
});

test('표 이름을 바꾸면 가리키는 곳도 함께, 글자와 주석은 그대로', () => {
  const { sql, note } = d.renameTable(SHOP, 'users', 'members');
  assert.match(sql, /CREATE TABLE members \(/);
  assert.match(sql, /REFERENCES members\(id\) ON DELETE CASCADE/);
  assert.match(sql, /INSERT INTO users VALUES \(1, 'a@b\.c', 'users'\)/);          // 모르는 문장은 안 건드리고 알려 준다
  assert.match(note, /INSERT/);
});

test('칸 이름을 바꾸면 제약·인덱스·설명까지', () => {
  const { sql } = d.renameColumn(SHOP, 'orders', 'status', 'state');
  assert.match(sql, /state VARCHAR\(10\) DEFAULT 'ready' CHECK \(state IN \('ready', 'paid'\)\)/);
  assert.match(sql, /UNIQUE \(user_id, state\)/);
  assert.match(sql, /ON orders \(state, total\) WHERE state = 'ready'/);
  const id = d.renameColumn(SHOP, 'users', 'id', 'user_no').sql;
  assert.match(id, /REFERENCES users\(user_no\)/);
  assert.match(id, /orders \(\n {2}id BIGINT/);
  assert.match(d.renameColumn(SHOP, 'orders', 'total', 'sum').sql, /COMMENT ON COLUMN orders\.sum IS/);
});

test('칸 넣기: 마지막 칸 뒤, 제약보다 앞, 설명은 제자리', () => {
  const { sql } = d.addColumn(SHOP, 'orders', 'memo', 'TEXT');
  assert.match(sql, /total DECIMAL\(12,2\),\n {2}memo TEXT,\n {2}CONSTRAINT ck/);
  const last = d.addColumn('CREATE TABLE a (\n  id INT, -- 번호\n  b INT -- 끝\n);', 'a', 'c', 'INT').sql;
  assert.equal(last, 'CREATE TABLE a (\n  id INT, -- 번호\n  b INT, -- 끝\n  c INT\n);');
  assert.equal(d.addColumn('CREATE TABLE a (id INT, b INT);', 'a', 'c', 'INT').sql, 'CREATE TABLE a (id INT, b INT, c INT);');
});

test('칸 지우기: 기대던 것까지 정리하고 나머지는 그대로', () => {
  const { sql } = d.dropColumn(SHOP, 'orders', 'status');
  assert.deepEqual(cols(sql, 'orders'), ['id', 'user_id', 'total']);
  assert.match(sql, /UNIQUE \(user_id\)/);
  assert.doesNotMatch(sql, /ix_status/);
  assert.match(sql, /로그인에 씀/);
  const mail = d.dropColumn(SHOP, 'users', 'name').sql;                         // 마지막 칸: 앞 칸의 쉼표도 사라진다
  assert.match(mail, /UNIQUE {2}-- 로그인에 씀\n\);/);
  const id = d.dropColumn(SHOP, 'users', 'id').sql;                             // 가리키던 관계가 끊긴다
  assert.deepEqual(model(id).relations, []);
  assert.throws(() => d.dropColumn('CREATE TABLE a (id INT);', 'a', 'id'), /하나는/);
});

test('표 지우기: 가리키던 관계·인덱스·바로 위 주석까지', () => {
  const { sql } = d.dropTable(SHOP, 'users');
  assert.deepEqual(model(sql).tables.map(t => t.name), ['orders']);
  assert.match(sql, /user_id BIGINT NOT NULL,/);
  assert.doesNotMatch(sql, /-- 회원/);
  const o = d.dropTable(SHOP, 'orders').sql;
  assert.doesNotMatch(o, /ix_status|COMMENT ON/);
});

test('표 넣기와 이름 검사', () => {
  const { sql } = d.addTable(SHOP, 'coupons');
  assert.match(sql, /\n\nCREATE TABLE coupons \(\n {2}id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY\n\);\n$/);
  assert.match(d.addTable('CREATE TABLE a (id INT)', 'b').sql, /\(id INT\);\n\nCREATE TABLE b/);         // 빠진 세미콜론
  assert.match(d.addTable('CREATE TABLE `a` (`id` INT AUTO_INCREMENT PRIMARY KEY);', 'order').sql, /CREATE TABLE `order` \(\n {2}id BIGINT AUTO_INCREMENT/);
  assert.match(d.addTable('', 'user').sql, /CREATE TABLE "user"/);
  assert.match(d.addTable('', '배송지').sql, /CREATE TABLE 배송지 \(/);
  assert.throws(() => d.addTable(SHOP, 'Users'), /이미/);
  for (const bad of ['', 'a;b', 'a--b', 'x(', "a'b"]) assert.throws(() => d.addTable(SHOP, bad), d.EditError);
});

test('필수·유일·기본값·설명·타입', () => {
  let s = d.setNotNull(SHOP, 'orders', 'total', true).sql;
  assert.match(s, /total DECIMAL\(12,2\) NOT NULL,/);
  assert.equal(d.setNotNull(s, 'orders', 'total', false).sql, SHOP);
  s = d.setUnique(SHOP, 'users', 'email', false).sql;
  assert.match(s, /email VARCHAR\(100\) NOT NULL, {2}-- 로그인에 씀/);
  assert.equal(d.setUnique(s, 'users', 'email', true).sql, SHOP);
  assert.match(d.setDefault(SHOP, 'users', 'name', "'손님'").sql, /name VARCHAR\(50\) DEFAULT '손님'\n/);
  assert.match(d.setDefault(SHOP, 'orders', 'status', '').sql, /status VARCHAR\(10\) CHECK/);
  assert.throws(() => d.setDefault(SHOP, 'orders', 'total', "0; DROP TABLE users"), d.EditError);
  assert.equal(col(d.setNote(SHOP, 'orders', 'user_id', '산 사람').sql, 'orders', 'user_id').note, '산 사람');
  assert.equal(col(d.setNote(SHOP, 'users', 'name', '부르는 이름').sql, 'users', 'name').note, '부르는 이름');
  assert.equal(col(d.setNote(SHOP, 'users', 'email', '').sql, 'users', 'email').note, '');
  assert.equal(col(SHOP, 'orders', 'total').note, '합계');                      // COMMENT ON COLUMN
  assert.match(d.setNote(SHOP, 'orders', 'total', "손님's 합").sql, /orders\.total IS '손님''s 합';/);
  assert.doesNotMatch(d.setNote(SHOP, 'orders', 'total', '').sql, /COMMENT ON/);
  assert.match(d.setType(SHOP, 'orders', 'total', 'BIGINT').sql, /total BIGINT,/);
  for (const bad of ['', 'INT, x INT', 'INT); DROP TABLE a; --', 'INT)']) assert.throws(() => d.setType(SHOP, 'orders', 'total', bad), d.EditError);
});

test('기본 키: 하나는 칸 옆에, 둘이면 아래 한 줄로', () => {
  const two = d.setPrimary(SHOP, 'orders', 'user_id', true).sql;
  assert.match(two, /PRIMARY KEY \(id, user_id\)/);
  assert.equal((two.match(/PRIMARY KEY/g) || []).length, 2);                  // users 하나, orders 하나
  const back = d.setPrimary(two, 'orders', 'id', false).sql;
  assert.match(back, /PRIMARY KEY \(user_id\)/);
  const none = d.setPrimary(back, 'orders', 'user_id', false).sql;
  assert.equal(model(none).tables[1].columns.some(c => c.pk), false);
  const dump = 'CREATE TABLE a (x INT, y INT);\nALTER TABLE ONLY a ADD CONSTRAINT p PRIMARY KEY (x);\n';
  assert.match(d.setPrimary(dump, 'a', 'y', true).sql, /PRIMARY KEY \(x, y\)/);
});

test('관계 잇기: 상황에 맞는 문장으로', () => {
  const base = 'CREATE TABLE users (\n  id SERIAL PRIMARY KEY\n);\nCREATE TABLE posts (\n  id INT PRIMARY KEY\n);\n';
  const a = d.addRelation(base, 'posts', null, 'users');
  assert.equal(a.column, 'user_id');
  assert.match(a.sql, /user_id INT NOT NULL REFERENCES users\(id\)/);
  const later = d.addRelation(base, 'users', null, 'posts').sql;               // posts는 뒤에 만들어진다
  assert.match(later, /ALTER TABLE users ADD FOREIGN KEY \(post_id\) REFERENCES posts\(id\);\n$/);
  const my = d.addRelation(base.replace('SERIAL', 'BIGINT AUTO_INCREMENT'), 'posts', null, 'users').sql;
  assert.match(my, /user_id BIGINT NOT NULL,\n {2}FOREIGN KEY \(user_id\) REFERENCES users\(id\)\n\);/);
  assert.match(d.addRelation(base, 'users', null, 'users').sql, /parent_id INT REFERENCES users\(id\)/);
  for (const sql of [a.sql, later, my]) {
    const r = model(sql).relations;
    assert.equal(r.length, 1);
    assert.deepEqual(model(d.dropRelation(sql, r[0].id).sql).relations, []);
  }
  const typed = d.addRelation(SHOP + 'CREATE TABLE coupons (id BIGINT PRIMARY KEY);', 'orders', 'total', 'coupons');
  assert.match(typed.sql, /total BIGINT,/);
  assert.match(typed.note, /BIGINT로 바꿨어요/);
  assert.throws(() => d.addRelation('CREATE TABLE a (x INT); CREATE TABLE b (y INT);', 'a', null, 'b'), /기본 키가 없어요/);
});

test('칸 순서 바꾸기: 설명이 칸을 따라간다', () => {
  const s = 'CREATE TABLE a (\n  x INT, -- 엑스\n  y INT -- 와이\n);';
  const m = d.moveColumn(s, 'a', 'y', -1).sql;
  assert.deepEqual(cols(m, 'a'), ['y', 'x']);
  assert.equal(col(m, 'a', 'x').note, '엑스');
  assert.equal(col(m, 'a', 'y').note, '와이');
  const one = d.moveColumn(SHOP, 'users', 'name', -1).sql;
  assert.deepEqual(cols(one, 'users'), ['id', 'name', 'email']);
  assert.equal(col(one, 'users', 'email').note, '로그인에 씀');
});

test('pg_dump처럼 앞에 이름이 붙은 표', () => {
  const dump = `SELECT pg_catalog.set_config('search_path', '', false);\nCREATE TABLE public.users (\n  id uuid NOT NULL\n);\nCREATE TABLE public.posts (\n  id uuid NOT NULL,\n  user_id uuid\n);\nALTER TABLE ONLY public.users ADD CONSTRAINT p PRIMARY KEY (id);\n`;
  assert.match(d.addRelation(dump, 'posts', 'user_id', 'users').sql, /user_id uuid REFERENCES public\.users\(id\)/);
  assert.match(d.addTable(dump, 'tags').sql, /CREATE TABLE public\.tags \(/);
  assert.match(d.applyActs(dump, [{ op: 'index', table: 'posts', cols: ['user_id'], name: 'ix' }]).sql, /CREATE INDEX ix ON public\.posts \(user_id\);\n$/);
  assert.deepEqual(model('REM 오라클 설명\n\\connect x\nCREATE TABLE a (id INT);').tables.map(t => t.name), ['a']);
});

test('점검의 고치기', () => {
  const acts = [{ op: 'unique', table: 'orders', cols: ['user_id', 'total'] }, { op: 'check', table: 'orders', column: 'total', expr: '>= 0' }, { op: 'type', table: 'orders', column: '없는칸', type: 'INT' }];
  const r = d.applyActs(SHOP, acts);
  assert.match(r.sql, /UNIQUE \(user_id, total\),\n {2}CHECK \(total >= 0\)\n\);/);
  assert.match(r.note, /3가지 중 2가지/);
  assert.throws(() => d.applyActs(SHOP, [acts[2]]), d.EditError);
  assert.match(d.applyActs('CREATE TABLE a (\n  msg TEXT\n);', [{ op: 'addId', table: 'a' }]).sql, /\(\n {2}id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,\n {2}msg TEXT\n\)/);
  assert.match(d.applyActs(SHOP, [{ op: 'index', table: 'orders', cols: ['user_id'], name: 'one', unique: true, where: ['status', "= 'paid'"] }]).sql, /CREATE UNIQUE INDEX one ON orders \(user_id\) WHERE status = 'paid';/);
});

test('말로 고치기의 할 일', () => {
  const r = d.applyActs(SHOP, [{ op: 'addTable', name: 'reviews', columns: [{ name: 'rating', type: 'INT' }] }, { op: 'relation', table: 'reviews', column: null, to: 'users' }, { op: 'dropColumn', table: 'orders', column: '없는칸' }, { op: 'dropColumn', table: 'orders', column: 'total' }]);
  assert.deepEqual(r.did, [true, true, false, true]);
  const was = model(SHOP), now = model(r.sql), part = d.changedParts(was, now);
  assert.equal(part.reviews, 'all');
  assert.deepEqual(part.orders, []);
  assert.equal(part.users, undefined);
  assert.equal(d.applyActs(r.sql, [{ op: 'dropTable', table: 'reviews' }]).sql.includes('reviews'), false);
});

test('달라진 줄', () => {
  assert.deepEqual(d.lineDiff('a (\n  x INT\n);', 'a (\n  x INT,\n  y INT\n);'), [{ sign: '+', text: '  y INT' }]);
  assert.deepEqual(d.lineDiff('1\n2\n3\n4\n5', '1\nb\n3\n4').map(l => l.sign + l.text), ['-2', '+b', '…', '-5']);
  assert.deepEqual(d.lineDiff('같다', '같다'), []);
});

test('표 설명', () => {
  const note = (sql, t) => model(sql).tables.find(x => x.name === t).note, C = 'CREATE TABLE a (\n  id INT, -- 번호\n  x INT\n);';
  const one = d.setTableNote(C, 'a', "가게 '회원'").sql;
  assert.equal(one, "CREATE TABLE a (  -- 가게 '회원'\n  id INT, -- 번호\n  x INT\n);");
  assert.equal(note(one, 'a'), "가게 '회원'");
  assert.equal(d.setTableNote(one, 'a', '').sql, C);
  assert.equal(note(d.dropColumn(one, 'a', 'id').sql, 'a'), "가게 '회원'");             // 첫 칸을 지워도 설명은 남는다
  assert.equal(note(d.addRelation(`${one}\nCREATE TABLE p (id INT PRIMARY KEY);`, 'a', null, 'p').sql, 'a'), "가게 '회원'");
  const flat = d.setTableNote('CREATE TABLE a (id INT, x INT);', 'a', '한 줄').sql;
  assert.deepEqual([note(flat, 'a'), cols(flat, 'a')], ['한 줄', ['id', 'x']]);
  const up = '-- 회원\nCREATE TABLE u (\n  id INT\n);';
  assert.equal(note(up, 'u'), '회원');
  assert.equal(d.setTableNote(up, 'u', '손님').sql, up.replace('회원', '손님'));
  assert.equal(d.setTableNote(up, 'u', '').sql, 'CREATE TABLE u (\n  id INT\n);');
  assert.equal(note('-- ===== 결제 =====\nCREATE TABLE u (id INT);', 'u'), '');
  const said = "CREATE TABLE u (id INT);\nCOMMENT ON TABLE u IS '회원';\n";
  assert.equal(note(said, 'u'), '회원');
  assert.match(d.setTableNote(said, 'u', "a'b").sql, /IS 'a''b';/);
  assert.equal(d.setTableNote(said, 'u', '').sql.includes('COMMENT'), false);
  const my = "CREATE TABLE `u` (\n  id INT\n) ENGINE=InnoDB COMMENT='회원';";
  assert.equal(note(my, 'u'), '회원');
  assert.match(d.setTableNote(my, 'u', '손님').sql, /COMMENT='손님'/);
});

test('방언 짐작', () => {
  assert.equal(dialectOf(SHOP), 'postgres');
  assert.equal(dialectOf('CREATE TABLE `a` (id INT) ENGINE=InnoDB'), 'mysql');
});
test('ALTER TABLE로 더한 칸도 보이고, 고치면 표 안으로 옮긴다', () => {
  const sql = "CREATE TABLE a (\n  id INT PRIMARY KEY\n);\n\nALTER TABLE a ADD COLUMN note TEXT NOT NULL;\nALTER TABLE a ADD COLUMN b_id INT REFERENCES b(id) ON DELETE CASCADE, ADD CONSTRAINT u UNIQUE (note);\n\nCREATE TABLE b (\n  id INT PRIMARY KEY\n);\nALTER TABLE b ADD (x NUMBER(3), y VARCHAR2(10));\nALTER TABLE b ADD COLUMN IF NOT EXISTS a_id INT REFERENCES a(id);\n";
  const m = toModel(readDdl(sql)); assert.deepEqual(m.tables.map(t => t.columns.map(c => c.name)), [['id', 'note', 'b_id'], ['id', 'x', 'y', 'a_id']]); assert.equal(m.relations.length, 2);
  const out = tuckLate(sql), n = readDdl(out); assert.deepEqual(toModel(n).tables.map(t => t.columns), m.tables.map(t => t.columns)); assert.ok(n.tables.every(t => t.columns.every(c => c.late === undefined))); assert.equal(toModel(n).relations.length, 2);
  assert.match(out, /ALTER TABLE a ADD FOREIGN KEY \(b_id\) REFERENCES b\(id\) ON DELETE CASCADE;/); assert.match(out, /ADD CONSTRAINT u UNIQUE/); assert.equal(tuckLate(out), out);
  assert.match(addColumn(out, 'a', 'z', 'INT').sql, /b_id INT,\n {2}z INT/);
});
test('부모를 지울 때', () => {
  const sql = "CREATE TABLE a (id INT PRIMARY KEY);\nCREATE TABLE b (id INT, a_id INT REFERENCES a(id) ON DELETE SET NULL, c_id INT REFERENCES a, FOREIGN KEY (id) REFERENCES a(id));", go = (id, h) => setOnDelete(sql, id, h).sql;
  assert.match(go('b.a_id>a', 'CASCADE'), /a_id INT REFERENCES a\(id\) ON DELETE CASCADE,/); assert.match(go('b.a_id>a', ''), /a_id INT REFERENCES a\(id\),/); assert.match(go('b.c_id>a', 'RESTRICT'), /c_id INT REFERENCES a ON DELETE RESTRICT,/); assert.match(go('b.id>a', 'CASCADE'), /REFERENCES a\(id\) ON DELETE CASCADE\);/);
});
