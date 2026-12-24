import test from 'node:test';
import assert from 'node:assert/strict';
import { tableSql } from './tableSql.js';

const ddl = `CREATE TABLE orders (id BIGINT PRIMARY KEY, ${'x INT, '.repeat(200)} y INT); 이 설계 봐줘`;
const chat = [{ sender: 'user', text: ddl }, { sender: 'ai', text: 'CREATE TABLE fake (id INT);' }, { sender: 'user', text: '고마워' }];

test('SQL을 물을 때 내가 준 테이블 정의를 자르지 않고 보낸다', () => {
  assert.equal(tableSql(chat, 'SELECT id FROM orders 이거 맞아?'), ddl);
  assert.equal(tableSql(chat, '회원별 주문 수 구하는 SQL로 짜줘'), ddl);
});
test('다른 질문에는 보내지 않는다', () => {
  assert.equal(tableSql(chat, '오늘 뭐 하지?'), '');
  assert.equal(tableSql([], 'SELECT 1'), '');
});
test('너무 길면 최근 것만 통째로', () => {
  const big = { sender: 'user', text: `CREATE TABLE a (${'x INT,'.repeat(35000)})` };
  assert.equal(tableSql([big, ...chat], 'select 1'), ddl);
});
