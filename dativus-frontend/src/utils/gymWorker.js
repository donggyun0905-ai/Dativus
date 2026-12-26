// 연습장의 데이터베이스가 사는 곳. 오래 걸리는 SQL은 화면이 이 워커를 통째로 끄고 다시 켠다.
import { PGlite } from '@electric-sql/pglite';
import { grade, openErd, openShop, tryMany, tryRun } from './gymRun.js';

let db;
const DO = {
  open: async ({ ddl, today }) => { db = await PGlite.create(); return ddl === null ? openShop(db) : openErd(db, ddl, today); },
  run: ({ sql }) => tryRun(db, sql),
  many: ({ steps }) => tryMany(db, steps),
  grade: ({ sql, problem }) => grade(db, sql, problem),
};
let line = Promise.resolve();
self.onmessage = ({ data }) => { line = line.then(async () => { try { self.postMessage({ id: data.id, value: await DO[data.type](data) }); } catch (e) { self.postMessage({ id: data.id, failed: e?.message || String(e) }); } }); };
