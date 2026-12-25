import test from 'node:test';
import assert from 'node:assert/strict';
import * as x from './erdExport.js';
import { crc32 } from './zip.js';
import { addGroup, addMemo, setMemo, tidy } from './erdTidy.js';

const SQL = `CREATE TABLE users (  -- 회원
  id BIGINT PRIMARY KEY,
  email VARCHAR(100) NOT NULL UNIQUE,  -- 로그인 | "아이디"
  "주문 수" INT DEFAULT 0
);
CREATE TABLE orders (
  id BIGINT PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id),
  total DECIMAL(12,2),
  UNIQUE (user_id, total),
  CHECK (total >= 0)
);
CREATE INDEX ix ON orders (total) WHERE total > 0;
`;
let extra = addGroup(tidy(null), ['orders'], '결제 & 돈').extra;
extra = addMemo(extra, { x: 0, y: 0 }).extra;
extra = setMemo(extra, 'm1', { text: '환불은\n나중에 <b>' });

test('정의서 내용', () => {
  const [u, o] = x.describe(SQL, extra);
  assert.deepEqual([u.note, o.group, o.to], ['회원', '결제 & 돈', ['users']]);
  assert.deepEqual(o.rules, ['UNIQUE (user_id, total)', 'CHECK (total >= 0)', 'CREATE INDEX ix ON orders (total) WHERE total > 0']);
  assert.equal(u.columns[0].notnull, true);
});
test('마크다운', () => {
  const md = x.toMarkdown('가게', SQL, extra);
  assert.match(md, /^# 가게\n\n표 2개 · 관계 1개\n/);
  assert.match(md, /users \|\|--o\{ orders : "user_id"/);
  assert.match(md, /DECIMAL total\n/);
  assert.match(md, /VARCHAR email UK "로그인 \| '아이디'"/);
  assert.match(md, /\| `email` \| `VARCHAR\(100\)` \| {2}\| ○ \| ○ \| {2}\| {2}\| 로그인 \\\| "아이디" \|/);
  assert.match(md, /- 환불은 나중에 \\<b\\>/);
  for (const line of md.split('\n').filter(l => l.startsWith('| '))) assert.ok([6, 7, 10].includes(line.split(/(?<!\\)\|/).length), line);
  assert.equal(x.toMarkdown('빈 것', '', tidy(null)), '# 빈 것\n\n표 0개 · 관계 0개\n');
});
test('엑셀', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  const text = new TextDecoder().decode(x.toXlsx('가게', SQL, extra));
  assert.ok(text.startsWith('PK'));
  assert.match(text, /<sheet name="표 목록" sheetId="1" r:id="rId1"\/><sheet name="users"/);
  assert.match(text, /결제 &amp; 돈/);
  assert.match(text, /<hyperlink ref="H7" location="'users'!A1"/);
  assert.match(text, /환불은\n나중에 &lt;b&gt;/);
});
test('시트 이름과 파일 이름', () => {
  const long = 'a'.repeat(40), names = x.sheetNames(['Users', 'users', long, `${long}b`, 'a/b', '표 목록', 'History'], ['표 목록']);
  assert.equal(new Set(names.map(n => n.toLowerCase())).size, names.length);
  assert.ok(names.every(n => n.length <= 31 && !/[[\]:*?/\\]/.test(n)));
  assert.equal(x.fileName('가게: 1/2차 ', 'md'), '가게 1 2차.md');
  assert.equal(x.fileName('..', 'png'), 'ERD.png');
});
