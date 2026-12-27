// 큰 데이터 연습장의 Spark 쪽: 주문 1억 줄을 회원 표와 잇고 날짜별로 저장하는 일을 흉내 낸다 (순수 함수)
// Spark의 규칙을 그대로 따른 것: 키 → 조각 계산(murmur3), 파일 묶어 읽기, 자동 조절(AQE)의 합치기와 쪼개기, 작은 표 퍼뜨리기(broadcast)의 기준.
// 시간은 어림이다: 어느 조각이 오래 걸리는지 견주는 데 쓰고, 진짜 초로 읽지 않는다.
export const MB = 1024 * 1024, ROWS = 100_000_000, ROW = 120, USERS = 200_000, DATES = 90;
export const JOB = { files: 100, cores: 16, mem: 4, shuffle: 200, aqe: true, join: 'auto', small: 60, hot: 0, salt: 1, write: 'asis', days: 90, what: 'join' };

const rot = (x, r) => (x << r) | (x >>> (32 - r)), k1 = (k) => Math.imul(rot(Math.imul(k, 0xcc9e2d51), 15), 0x1b873593), h1 = (h, k) => (Math.imul(rot(h ^ k, 13), 5) + 0xe6546b64) | 0, fin = (h, n) => { let x = h ^ n; x ^= x >>> 16; x = Math.imul(x, 0x85ebca6b); x ^= x >>> 13; x = Math.imul(x, 0xc2b2ae35); return x ^ (x >>> 16); };
/** Spark의 hash(): BIGINT와 INT. seed로 앞 칸의 값을 넘겨 여러 칸을 잇는다 */
export const hashLong = (v, seed = 42) => fin(h1(h1(seed, k1(v | 0)), k1(Math.floor(v / 4294967296) | 0)), 8), hashInt = (v, seed = 42) => fin(h1(seed, k1(v | 0)), 4);
export const slot = (h, n) => ((h % n) + n) % n;

/** 회원마다 주문이 몇 줄인가. 0번은 비회원: 전체의 hot만큼 몰린다 */
export function countsOf(hot, rows = ROWS, users = USERS) {
  const c = new Float64Array(users + 1), rest = rows * (1 - hot); let w = 0; for (let u = 1; u <= users; u++) w += 1 / (u + 3000); let used = 0;
  for (let u = 1; u <= users; u++) { c[u] = Math.floor((rest * (1 / (u + 3000))) / w); used += c[u]; } if (hot) c[0] = rows - used; else c[1] += rows - used; return c;
}
/** 셔플 뒤 조각마다 몇 줄 */
export function spread(counts, n, salt = 1) {
  const out = new Float64Array(n); for (let u = 0; u < counts.length; u++) { if (!counts[u]) continue; if (salt === 1) out[slot(hashLong(u), n)] += counts[u]; else { const h = hashLong(u); for (let s = 0; s < salt; s++) out[slot(hashInt(s, h), n)] += counts[u] / salt; } } return out;
}
/** 파일들을 읽는 조각으로 묶기. sizes: 바이트 → 조각마다 바이트 */
export function packFiles(sizes, cores, most = 128 * MB, open = 4 * MB) {
  const total = sizes.reduce((a, b) => a + b + open, 0), max = Math.min(most, Math.max(open, total / cores)), pieces = [];
  for (const s of sizes) for (let at = 0; at < s; at += max) pieces.push(Math.min(max, s - at)); pieces.sort((a, b) => b - a);
  const out = []; let now = 0, any = false; for (const p of pieces) { if (any && now + p > max) { out.push(now); now = 0; } now += p + open; any = true; } if (any) out.push(now); return { tasks: out.length, bytes: out };
}
/** AQE의 합치기: 이웃한 작은 조각을 목표 크기까지 → [[조각 번호…]] */
export function coalesce(sizes, cores, advisory = 64 * MB, least = MB) {
  const total = sizes.reduce((a, b) => a + b, 0), target = Math.max(Math.min(advisory, Math.ceil(total / cores)), least), out = []; let list = [], sum = 0;
  sizes.forEach((s, i) => { if (list.length && sum + s > target) { if (sum) out.push(list); list = []; sum = 0; } list.push(i); sum += s; }); if (sum) out.push(list); return out;      // 빈 조각은 일을 시키지 않는다
}
/** AQE의 쪼개기: 읽은 조각(maps)의 결과를 목표 크기까지 묶어 나눈다. 읽은 조각 하나보다 잘게는 못 나눈다 */
export const cutInto = (size, maps, goal) => Math.ceil(maps / Math.max(1, Math.floor(goal / (size / maps))));
const mid = (l) => { const s = [...l].sort((a, b) => a - b), k = s.length >> 1; return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2; };
/** 여러 일을 코어에 차례로 맡긴다 → {end, lanes: [[{at, len, i}]]} */
export function schedule(tasks, cores) {
  const free = new Float64Array(cores), lanes = Array.from({ length: cores }, () => []); tasks.forEach((len, i) => { let c = 0; for (let k = 1; k < cores; k++) if (free[k] < free[c]) c = k; lanes[c].push({ at: free[c], len, i }); free[c] += len; }); return { end: Math.max(0, ...free), lanes };
}

/** 읽는 조각마다 미리 더한 뒤 보내면, 회원 하나는 조각마다 많아야 한 줄이다. count줄이 tasks조각에 흩어졌을 때 한 줄이라도 있는 조각의 수 */
export const partial = (count, tasks) => tasks * (1 - (1 - 1 / tasks) ** count);
/** 회원마다 묶기. sum: 더하기나 세기 (미리 더해서 보낸다), list: 순서대로 늘어놓거나 가운데 값 찾기 (모두 모아야 한다). salt: 흩어서 한 번 줄인 뒤 다시 모은다 */
function groupJob(j, read, each, stages) {
  const counts = countsOf(j.hot), wide = j.what === 'list', two = j.salt > 1 && !wide, notes = [], sent = Float64Array.from(counts, c => (c ? (wide ? c : partial(c, read.tasks)) : 0)), room = j.mem * 1024 * 0.3, unit = wide ? ROW : 24;
  const reduce = (id, name, rowsOf, bytes) => { let size = Array.from(rowsOf, r => (r * bytes) / MB); if (j.aqe) size = coalesce(size.map(s => s * MB), j.cores).map(g => g.reduce((a, i) => a + size[i], 0)); const spill = size.map(m => Math.max(0, m * 3 - room)); stages.push({ id, name, mb: size, spill, tasks: size.map((m, i) => 0.1 + (m * 1.1) / 40 + spill[i] / 60) }); };
  stages[0].tasks = stages[0].tasks.map(t => t + (wide ? each / 100 : each / 150)); stages[0].name = wide ? '읽기' : '읽고 미리 더하기';
  if (wide && j.salt > 1) notes.push('순서대로 늘어놓는 일은 흩어 놓으면 답이 달라져서, 소금을 쓰지 못해요.');
  reduce('join', two ? '흩어서 더하기' : wide ? '모아서 늘어놓기' : '모아서 더하기', spread(sent, j.shuffle, two ? j.salt : 1), unit); if (two) reduce('last', '다시 모아 더하기', spread(Float64Array.from(sent, c => Math.min(c, j.salt)), j.shuffle), 24);
  if (wide && j.aqe && j.hot) notes.push('자동 조절은 두 표를 이을 때만 큰 조각을 쪼개요. 묶을 때는 한 회원이 한 조각에 있어야 해서 쪼갤 수 없어요.');
  for (const s of stages) Object.assign(s, schedule(s.tasks, j.cores), { most: Math.max(...s.tasks), mid: mid(s.tasks) });
  const sum = (l) => l.reduce((a, b) => a + b, 0), time = sum(stages.map(s => s.end)), files = stages.at(-1).tasks.length, rows = sum(Array.from(sent));
  return { job: j, kind: 'group', failed: '', notes, stages, time, files, size: (USERS * 24) / MB / files, spill: sum(stages.map(s => sum(s.spill || []))), read: read.tasks, shuffled: (rows * unit) / MB, sent: 0, moved: rows, idle: 1 - sum(stages.map(s => sum(s.tasks))) / (time * j.cores) };
}

export function runJob(input) {
  const j = { ...JOB, ...input }, total = ROWS * ROW, notes = [], read = packFiles(Array(j.files).fill(total / j.files), j.cores), each = total / read.tasks / MB;
  // 1. 읽기: 파일을 여는 데 드는 시간이 파일마다
  const stages = [{ id: 'read', name: '읽기', tasks: Array.from({ length: read.tasks }, () => 0.2 + each / 80 + (0.15 * j.files) / read.tasks), mb: Array(read.tasks).fill(each) }];
  if (j.what !== 'join') return groupJob(j, read, each, stages);
  const kind = j.join === 'auto' ? (j.small <= 10 ? 'broadcast' : 'shuffle') : j.join, heap = j.mem * 1024;
  let failed = '', rows, mbs;
  if (kind === 'broadcast') {
    if (j.small * 4 > heap * 0.6) failed = `회원 표 ${j.small.toLocaleString()}MB를 풀면 메모리에서 네 배쯤 돼요. 코어마다 ${j.mem}GB로는 들고 있을 수 없어서 모든 일꾼이 메모리 부족으로 죽어요.`;
    rows = Array(read.tasks).fill(ROWS / read.tasks); mbs = Array(read.tasks).fill(each); stages[0].tasks = stages[0].tasks.map(t => t + each / 100 + j.small / 200);
  } else {
    const all = Array.from(spread(countsOf(j.hot), j.shuffle, j.salt)), size = all.map(r => (r * ROW) / MB); let groups = size.map((_, i) => ({ mb: size[i], rows: all[i], from: [i] }));
    if (j.aqe) {
      const typical = Math.max(mid(size), 1 / MB), skew = size.map(s => s > 256 && s > typical * 5), ok = size.filter((_, i) => !skew[i]), goal = Math.max(64, ok.length ? ok.reduce((a, b) => a + b, 0) / ok.length : 64), out = []; let run = [];
      const flush = () => { if (run.length) for (const g of coalesce(run.map(i => size[i] * MB), j.cores)) { const from = g.map(k => run[k]); out.push({ mb: from.reduce((s, i) => s + size[i], 0), rows: from.reduce((s, i) => s + all[i], 0), from }); } run = []; };
      size.forEach((s, i) => { if (!skew[i]) { run.push(i); return; } flush(); const n = cutInto(s, read.tasks, goal); for (let k = 0; k < n; k++) out.push({ mb: s / n, rows: all[i] / n, from: [i], cut: n }); }); flush();
      if (skew.some(Boolean)) notes.push(`큰 조각 ${skew.filter(Boolean).length}개를 Spark가 알아서 쪼갰어요.`); groups = out;
    }
    mbs = groups.map(g => g.mb); rows = groups.map(g => g.rows); const room = heap * 0.6 * 0.5;
    stages[0].tasks = stages[0].tasks.map(t => t + each / 100); stages.push({ id: 'join', name: '잇기', mb: mbs, spill: mbs.map(m => Math.max(0, m * 3 - room)), tasks: mbs.map(m => 0.1 + (m * 1.1) / 40 + Math.max(0, m * 3 - room) / 60) });
  }
  // 3. 저장: 날짜별 폴더. 일꾼마다 날짜마다 파일을 하나씩 연다
  let files, size; const days = j.days;
  if (j.write === 'day') { const n = Array(j.shuffle).fill(0); for (let d = 0; d < days; d++) n[slot(hashInt(20723 + d), j.shuffle)]++; const used = n.filter(Boolean); files = days; size = (total * 0.35) / MB / files; stages.push({ id: 'write', name: '날짜로 다시 나눠 저장', mb: used.map(k => (k * total) / MB / days), tasks: used.map(k => 0.2 + (k * total) / MB / days / 50) }); }
  else { const filled = rows.map(r => Math.min(days, Math.round(days * (1 - Math.exp(-r / days))))); files = filled.reduce((a, b) => a + b, 0); size = (total * 0.35) / MB / Math.max(1, files); const s = stages.at(-1); s.tasks = s.tasks.map((t, i) => t + mbs[i] / 60 + filled[i] * 0.05); s.name += ' + 저장'; }
  for (const s of stages) Object.assign(s, schedule(s.tasks, j.cores), { most: Math.max(...s.tasks), mid: mid(s.tasks) });
  const spill = stages.reduce((a, s) => a + (s.spill || []).reduce((x, y) => x + y, 0), 0), time = stages.reduce((a, s) => a + s.end, 0);
  return { job: j, kind, failed, notes, stages, time, files, size, spill, read: read.tasks, shuffled: (kind === 'broadcast' ? 0 : total / MB) + (j.write === 'day' ? total / MB : 0), sent: kind === 'broadcast' ? j.small : 0, idle: 1 - stages.reduce((a, s) => a + s.tasks.reduce((x, y) => x + y, 0), 0) / (time * j.cores) };
}
