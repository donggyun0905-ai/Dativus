// 파일로 쌓기: 100만 줄을 Parquet 파일로 나눠 담을 때, 질문마다 어느 파일의 어느 묶음을 읽는지 센다. 묶음마다 적힌 최솟값·최댓값만 보고 건너뛴다 (순수 함수)
import { COLS, QUERIES, layOut, makeRows, whereOf } from './clickSim.js';

export const LAKE = { sort: 'ts', by: 'day', group: 10000 };
export const SORTS = { '': '들어온 대로 (섞임)', ts: '시각', user_id: '회원', country: '나라, 종류' }, FOLDERS = { '': '나누지 않음', month: '달마다', day: '날마다', user: '회원 16묶음마다' };
/** 진짜로 잰 크기 (같은 100만 줄, 시각 순서, pyarrow). 단위 MB */
export const FORMATS = [['JSON (한 줄에 하나)', 124.4], ['CSV', 50.4], ['CSV를 gzip으로', 18.1], ['Parquet (snappy)', 16.7], ['Parquet (zstd)', 11.6]];
let made, mixed;
/** 여러 곳에서 섞여 들어온 순서 */
const shuffled = (rows) => { if (mixed) return mixed; const at = Uint32Array.from({ length: rows.n }, (_, i) => i); let s = 5; for (let i = rows.n - 1; i > 0; i--) { s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff; const j = s % (i + 1), t = at[i]; at[i] = at[j]; at[j] = t; } const out = { n: rows.n }; for (const c of Object.keys(COLS)) { out[c] = new rows[c].constructor(rows.n); for (let i = 0; i < rows.n; i++) out[c][i] = rows[c][at[i]]; } return (mixed = out); };
export function lookLake(input) {
  const c = { ...LAKE, ...input }, base = (made ||= makeRows()), rows = c.sort ? base : shuffled(base), lay = layOut(rows, c.sort === 'country' ? ['country', 'event'] : c.sort ? [c.sort] : [], c.by), files = lay.parts.map(p => { const groups = []; for (let s = 0; s < p.rows.length; s += c.group) { const end = Math.min(p.rows.length, s + c.group), g = { n: end - s }; for (const k of Object.keys(COLS)) { let lo = Infinity, hi = -Infinity; for (let j = s; j < end; j++) { const v = rows[k][p.rows[j]]; if (v < lo) lo = v; if (v > hi) hi = v; } g[k] = [lo, hi]; } groups.push(g); } return { id: p.id, groups }; });
  const all = files.reduce((a, f) => a + f.groups.length, 0);
  return { cfg: c, n: rows.n, files: files.length, groups: all, asks: QUERIES.map(q => { const w = whereOf(rows, q); let open = 0, read = 0, n = 0; const hit = files.map(f => { const one = c.by === 'user' && w.user_id && w.user_id[0] % 16 !== f.id, away = one || (c.by && c.by !== 'user' && w.ts && !f.groups.some(g => g.ts[1] >= w.ts[0] && g.ts[0] <= w.ts[1])); if (!away) open++; return f.groups.map(g => { const on = !away && Object.entries(w).every(([k, [a, b]]) => g[k][1] >= a && g[k][0] <= b); if (on) { read++; n += g.n; } return on ? 1 : 0; }); }); return { id: q.id, open, read, rows: n, bytes: n * q.cols.reduce((a, k) => a + COLS[k][1], 0), hit }; }) };
}
export function reviewLake(input) {
  const c = { ...LAKE, ...input }, out = [], say = (level, what, why, fix, doing) => out.push({ level, what, why, fix, doing });
  if (!c.sort) say('주의', '섞인 채로 담으면 건너뛸 묶음이 없어요', '묶음마다 최솟값과 최댓값만 적혀 있어요. 섞여 있으면 어느 묶음이든 “있을 수도 있음”이 돼서 다 열어 봐요.', { sort: 'user_id' }, '자주 찾는 칸으로 정렬해 담기');
  if (c.by === 'user') say('위험', '회원으로 폴더를 나누면 날마다 모든 폴더에 써야 해요', '하루치를 넣을 때마다 작은 파일이 열여섯 개씩 생겨요. 오래된 날을 지우기도 어려워요.', { by: 'month' }, '달마다로');
  if (!c.by) say('주의', '한 기간만 다시 넣을 방법이 없어요', '폴더가 없으면 그 기간 것만 지우고 다시 쓸 수 없어서 전부 다시 써야 해요. 다시 돌려도 안전하려면 나눠야 해요.', { by: 'month' }, '달마다로');
  if (c.by === 'day') say('제안', '이 크기에서는 하루가 너무 작아요', '100만 줄을 90일로 나누면 파일 하나에 1만 줄뿐이에요. 파일을 여는 시간이 더 길어져요. 하루가 수백 MB를 넘으면 날마다가 맞아요.', { by: 'month' }, '달마다로');
  if (c.group < 10000) say('주의', '묶음이 너무 작아요', '묶음마다 머리글이 붙고 압축도 덜 돼요. 클라우드에서는 묶음 하나를 읽을 때마다 요청이 한 번 나가요.', { group: 10000 }, '1만 줄로');
  if (c.group >= 100000 && c.by) say('제안', '묶음이 커서 건너뛸 틈이 적어요', '파일 하나에 묶음이 서너 개뿐이에요. 데이터가 커지면 저절로 나아지니, 여기서는 작게 나눠 보며 차이를 보세요.', { group: 10000 }, '1만 줄로');
  if (c.sort === 'ts' && c.by) say('제안', '폴더가 이미 날짜를 골라 줘요', '폴더 안에서는 회원처럼 다른 칸으로 정렬해 두면, 그 칸으로 찾을 때도 건너뛰어요. 대신 하루만 볼 때는 그 달을 다 읽어요.', { sort: 'user_id' }, '폴더 안에서는 회원 순서로');
  return out;
}
export const ICEBERG = `-- Spark에서 Iceberg 표 쓰기. 파일은 그대로 Parquet이고, “지금 어떤 파일들이 이 표인가”를 적은 목록이 더 있다
-- spark-sql --packages org.apache.iceberg:iceberg-spark-runtime-4.0_2.13:1.10.0 \\
--   --conf spark.sql.extensions=org.apache.iceberg.spark.extensions.IcebergSparkSessionExtensions \\
--   --conf spark.sql.catalog.lake=org.apache.iceberg.spark.SparkCatalog \\
--   --conf spark.sql.catalog.lake.type=hadoop --conf spark.sql.catalog.lake.warehouse=/data/lake -f iceberg.sql

CREATE TABLE IF NOT EXISTS lake.shop.orders (
  order_id BIGINT, user_id BIGINT, status STRING, amount INT, ordered_at TIMESTAMP, updated_at TIMESTAMP
) USING iceberg
PARTITIONED BY (days(ordered_at))                -- 날짜 칸을 따로 만들지 않아도 된다. 시각으로 물으면 알아서 그 날만 연다
TBLPROPERTIES ('format-version' = '2');
ALTER TABLE lake.shop.orders WRITE ORDERED BY user_id;

-- 새로 온 하루치
CREATE OR REPLACE TEMPORARY VIEW came AS SELECT * FROM VALUES
  (1, 7, 'paid', 12000, TIMESTAMP '2026-12-25 10:00:00', TIMESTAMP '2026-12-25 10:00:00'),
  (2, 8, 'paid', 9000, TIMESTAMP '2026-12-25 11:00:00', TIMESTAMP '2026-12-25 11:00:00')
  AS t(order_id, user_id, status, amount, ordered_at, updated_at);

-- 있으면 고치고 없으면 넣는다. 두 번 돌려도 같다. 도중에 죽으면 아무것도 바뀌지 않는다
MERGE INTO lake.shop.orders AS t USING came AS s ON t.order_id = s.order_id
WHEN MATCHED AND s.updated_at > t.updated_at THEN UPDATE SET *
WHEN NOT MATCHED THEN INSERT *;

-- 지난 모습 보기: 잘못 넣었을 때 되돌릴 수 있다
SELECT snapshot_id, committed_at, operation FROM lake.shop.orders.snapshots ORDER BY committed_at;
-- SELECT * FROM lake.shop.orders TIMESTAMP AS OF '2026-12-25 12:00:00';
-- CALL lake.system.rollback_to_snapshot('shop.orders', 번호);

-- 날마다 한 번: 작은 파일을 합치고, 7일 지난 옛 모습을 지운다. 안 하면 파일과 목록이 끝없이 는다
CALL lake.system.rewrite_data_files(table => 'shop.orders');
CALL lake.system.expire_snapshots(table => 'shop.orders', older_than => TIMESTAMP '2026-12-18 00:00:00', retain_last => 5);   -- 날짜는 식이 아니라 값으로 적는다

SELECT status, COUNT(*) AS n, SUM(amount) AS amount FROM lake.shop.orders GROUP BY status;
`;
