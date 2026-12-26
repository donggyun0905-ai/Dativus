// 결과 모아 보기: node tell.mjs <결과 폴더>
import fs from 'node:fs'; const D = process.argv[2], all = fs.readdirSync(D).filter(f => f.endsWith('.out.json')).map(f => JSON.parse(fs.readFileSync(`${D}/${f}`))), max = k => Math.max(...all.map(a => a.ms[k] || 0));
console.log(`ERD ${all.length}개 · 표 ${Math.min(...all.map(a => a.tables || 0))}~${Math.max(...all.map(a => a.tables || 0))}개 (모두 ${all.reduce((n, a) => n + (a.tables || 0), 0)}) · 관계 ${all.reduce((n, a) => n + (a.relations || 0), 0)} · 고침 ${all.reduce((n, a) => n + (a.edited || 0), 0)}번 · 연습 문제 ${all.reduce((n, a) => n + (a.problems || 0), 0)}개`);
console.log('가장 오래', Object.fromEntries(['read', 'layout', 'markdown', 'xlsx', 'gym', 'problems'].map(k => [k, max(k)])), '고침 한 번', Math.max(...all.map(a => a.slowEdit || 0)), 'ms');
const kinds = {}; for (const a of all) for (const [k, v] of Object.entries(a.bad)) if (!k.endsWith('#')) (kinds[k] ||= []).push([a.id, a.bad[k + '#'] ?? v.length, v]);
for (const [k, l] of Object.entries(kinds)) { console.log(`\n[${k}] ERD ${l.length}개, ${l.reduce((n, x) => n + x[1], 0)}건`); for (const [id, n, v] of l.slice(0, +process.argv[3] || 5)) console.log(`  ${id} (${n}) ${v.slice(0, 3).join(' | ').slice(0, 330)}`); }
const no = all.filter(a => a.cannot); if (no.length) console.log('\n연습장이 못 연다고 한 것', no.map(a => `${a.id}: ${a.cannot}`).slice(0, 8));
