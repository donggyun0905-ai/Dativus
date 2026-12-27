// 한 ERD에서 나온 코드를 한 폴더로 (순수 함수). 만드는 것은 도구마다 이미 있는 함수들이다
import { suggest } from './board.js';
import { toGrafana } from './boardGrafana.js';
import { clickOwn, clickTables } from './bigCode.js';
import { CLOUD, toCloudFiles } from './cloudCode.js';
import { forGym } from './gymErd.js';
import { design, factsOf } from './mart.js';
import { toDag } from './martPipe.js';
import { slugOf, toCode } from './pipeCode.js';
import { toQualityFiles } from './qualityCode.js';
import { EMPTY, planOf } from './qualityPlan.js';
import { ownOf, ownTables } from './streamOwn.js';
import { toStreamFiles } from './streamCode.js';

const file = (s, i, used) => { let n = String(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_+|_+$/g, '').slice(0, 40) || `n${i + 1}`; while (used.has(n)) n += '_2'; used.add(n); return n; };
/** world: link.js와 같다. pick: {mart, stream, click: 표 이름}, stream: 실시간 연습장의 설정 → {parts: [{dir, title, from, n}], files} */
export function toBundle(world, title, day, stream, pick = {}) {
  const ddl = forGym(world.sql).ddl, files = [], parts = [], put = (dir, name, from, list) => { if (!list?.length) return; parts.push({ dir, title: name, from, n: list.length }); list.forEach(f => files.push({ name: `${dir}/${f.name}`, text: f.text })); };
  put('1_tables', '원본 표', 'ERD', [{ name: 'schema.sql', text: `${ddl}\n` }]);
  const used = new Set(); put('2_pipelines', '파이프라인', `그려 둔 것 ${world.pipes.length}개`, world.pipes.map((p, i) => ({ name: `${file(slugOf(p.title, p.doc), i, used)}.py`, text: toCode(p.title, p.doc).files.find(f => f.name.endsWith('.py')).text })));
  const fact = factsOf(ddl).find(f => f.table === pick.mart) || factsOf(ddl)[0], m = fact && design(ddl, fact.table);
  if (m && !m.why) put('3_mart', '분석용 표', `${fact.table}에서 설계`, [{ name: '1_tables.sql', text: `${m.ddl}\n` }, { name: '2_first_fill.sql', text: `${m.fill}\n` }, ...(m.daily ? [{ name: '3_daily.sql', text: `${m.daily}\n` }, { name: `${m.fact.table.replace(/[^a-z0-9_]/g, '_')}_dag.py`, text: toDag(m, day) }] : [])]);
  const plan = planOf(ddl, world.plan || EMPTY); if (plan.tables.length) put('4_quality', '품질 검사', world.plan ? '골라 둔 검사' : '처음 추천', toQualityFiles(plan, day));
  const flow = ownTables(ddl).find(t => t.table === pick.stream) || ownTables(ddl)[0]; if (flow) put('5_stream', '실시간', `${flow.table}, 실시간 연습장의 설정`, toStreamFiles(stream, ownOf(ddl, flow.table)));
  const big = clickTables(ddl), clicks = big.filter(t => (pick.click ? t.table === pick.click : true)).slice(0, 3).map(t => clickOwn(ddl, t.table)).filter(Boolean); put('6_clickhouse', 'ClickHouse로 옮기기', clicks.map(c => c.table).join(', '), clicks.map((c, i) => ({ name: `${i + 1}_${c.table}.sql`, text: c.sql })));
  const names = new Set(), boards = world.boards.length ? world.boards : suggest(ddl) ? [{ title: '처음 추천', doc: suggest(ddl) }] : []; put('7_dashboard', '대시보드', world.boards.length ? `만들어 둔 것 ${world.boards.length}개` : '처음 추천', boards.map((b, i) => ({ name: `${file(b.title, i, names)}.json`, text: JSON.stringify(toGrafana(ddl, b.doc, b.title), null, 2) })));
  put('8_cloud', '클라우드', '배포 연습장의 기본 설정', toCloudFiles(CLOUD));
  const how = { '1_tables': '원본 표를 만든다. 이미 있으면 넘어간다', '2_pipelines': '`python 파일.py 2026-12-25` 처럼 하루치를 돌린다', '3_mart': '`psql -f 1_tables.sql`, `psql -v day=2026-12-25 -f 2_first_fill.sql`, 그다음 날마다 `3_daily.sql`', '4_quality': '`python quality.py`. 알림 주소는 ALERT_WEBHOOK에', '5_stream': '이 폴더에서 `docker compose up -d --build`. 연습용 DB가 따로 뜬다', '6_clickhouse': '표를 만들고 하루치를 옮긴다', '7_dashboard': 'Grafana의 Dashboards → New → Import에 올린다', '8_cloud': '진짜 AWS에 적용하면 돈이 든다. 폴더의 README부터 읽는다' };
  files.unshift({ name: 'README.md', text: `# ${title}\n\nERD 하나에서 나온 것들입니다. 앞 번호부터 봅니다. 모두 쓸 필요는 없습니다.\n\n| 폴더 | 무엇 | 어디서 왔나 | 쓰는 법 |\n|---|---|---|---|\n${parts.map(p => `| \`${p.dir}\` | ${p.title} | ${p.from.replaceAll('|', '/')} | ${how[p.dir]} |`).join('\n')}\n\n비밀번호는 어디에도 없습니다. DB 주소는 \`DATABASE_URL\` 환경 변수로 줍니다.\n\nERD를 바꾸면 이 묶음도 다시 받으세요. 무엇이 달라지는지는 Dativus의 “하나로 잇기 → 바꾸면 깨지는 곳”에서 먼저 볼 수 있습니다.\n` });
  return { parts, files };
}
