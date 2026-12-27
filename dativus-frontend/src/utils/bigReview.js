// 큰 데이터 연습장: 설정 봐주기, 문제, 셈 (순수 함수, 모델 없음)
import { CLICK, KEYS } from './clickSim.js';
import { runMerge } from './mergeSim.js';
import { JOB, runJob } from './sparkSim.js';

const has = (o, k) => o.includes(k);
/** ClickHouse 저장 순서 봐주기 → [{level, what, why, fix, doing}] */
export function reviewClick(input) {
  const c = { ...CLICK, ...input }, o = c.order, out = [], say = (level, what, why, fix, doing) => out.push({ level, what, why, fix, doing });
  if (!o.length) say('위험', '순서가 없어서 무엇을 물어도 다 읽어요', 'ClickHouse의 ORDER BY는 보여 주는 순서가 아니라 저장하는 순서예요. 이것이 색인 노릇을 해요.', { order: ['day', 'user_id'] }, '날짜, 회원 순서로');
  if (o[0] === 'event_id') say('위험', '모두 다른 번호가 맨 앞이에요', '번호로 한 줄 찾는 것만 빠르고, 날짜나 회원으로 물으면 다 읽어요. 뒤의 칸은 아무 쓸모가 없어요.', { order: ['day', ...o.filter(k => k !== 'event_id' && k !== 'day')].slice(0, 4), skip: 'event_id' }, '날짜를 앞에 두고, 번호는 건너뛰기 색인으로');
  if (has(o, 'ts') && (has(o, 'day') || has(o, 'hour'))) { const trap = o.findIndex(k => k === 'day' || k === 'hour') < o.indexOf('ts'); if (trap) say('위험', `앞의 ${has(o, 'day') ? '날짜' : '시간대'}가 쓰이지 않아요`, `정렬 키에 ts가 따로 있으면, WHERE ts >= … 조건은 ts에만 걸려요. 앞의 ${has(o, 'day') ? 'toDate(ts)' : 'toStartOfHour(ts)'}는 놀아요. 진짜 ClickHouse 25.8에서 재 보니 전부 다 읽었어요. 뒤의 ts를 빼거나, 물을 때 toDate(ts) 조건을 함께 적어야 해요.`, { order: o.filter(k => k !== 'ts') }, '뒤의 시각 빼기'); }
  if (o[0] === 'ts' && o.length > 1) say('주의', '시각이 맨 앞이면 뒤의 칸은 거의 쓸모가 없어요', '초까지 같은 줄이 드물어서, 그다음 칸으로는 정렬될 틈이 없어요. 날짜로 낮추면 하루 안에서 다시 정렬돼요.', { order: ['day', ...o.slice(1).filter(k => k !== 'day' && k !== 'hour')] }, '시각을 날짜로 낮추기');
  if (c.by === 'day') say('주의', '날마다 폴더가 하나씩 생겨요', '하루치가 묶음 두세 개뿐이라 잘게 쪼개지기만 해요. 1년이면 365개예요. 나누는 것은 빨리 찾으려고가 아니라, 오래된 것을 통째로 지우려고 해요.', { by: 'month' }, '달마다로');
  if (c.by === 'user') say('주의', '회원으로 나누면 지울 때 쓸 수 없어요', '오래된 것을 지우려면 모든 폴더를 고쳐 써야 해요. 회원을 빨리 찾는 일은 정렬 순서가 더 잘해요.', { by: 'month' }, '달마다로');
  if (c.skip && o[0] === c.skip) say('주의', `${KEYS[c.skip]}은 이미 맨 앞이라 건너뛰기 색인이 필요 없어요`, '저장할 때마다 색인을 만드는 값만 들어요.', { skip: '' }, '색인 빼기');
  if (c.skip === 'page') say('주의', '화면 번호는 묶음마다 거의 다 들어 있어요', '8천 줄 묶음 하나에 500가지가 골고루 섞여 있어서, 건너뛸 묶음이 없어요. 건너뛰기 색인은 드문 값에만 들어요.', { skip: '' }, '색인 빼기');
  const rank = { 위험: 0, 주의: 1 }; return out.sort((a, b) => rank[a.level] - rank[b.level]);
}

export const SHUFFLES = [20, 50, 200, 400, 1000, 5000];
const finer = (n) => Math.max(200, SHUFFLES.find(x => x > n) || n * 2);
function reviewGroup(j) {
  const r = runJob(j), out = [], say = (level, what, why, fix, doing) => out.push({ level, what, why, fix, doing }), s = r.stages.find(x => x.id === 'join');
  if (j.what === 'list' && s.most > s.mid * 4) say('위험', '한 회원의 것을 모두 한 조각에 모아요', `순서대로 늘어놓거나 가운데 값을 찾으려면 그 회원의 줄이 다 있어야 해요. 비회원 ${Math.round(j.hot * 100)}%가 조각 하나에 들어가고, 자동 조절도 소금도 듣지 않아요. 정말 다 필요한지부터 보세요. 합계나 개수면 되는 일이 많아요.`, { what: 'sum' }, '더하기로 바꿀 수 있다면');
  if (j.what === 'sum' && j.salt > 1) say('제안', '소금이 필요 없어요', '더하기와 세기는 읽는 쪽에서 먼저 더해 보내요. 비회원이 아무리 많아도 읽는 조각마다 한 줄이라 몰리지 않아요. 두 번 모으느라 오히려 손해예요.', { salt: 1 }, '소금 빼기');
  if (r.spill > 0 && s.most <= s.mid * 4) say('주의', '메모리에 다 못 들어가 디스크로 넘쳐요', '조각을 더 잘게 나누면 하나가 작아져요.', { shuffle: finer(j.shuffle) }, `조각을 ${finer(j.shuffle)}개로`);
  if (j.shuffle > 1000 && !j.aqe) say('주의', '조각이 너무 잘아요', '조각마다 켜고 끄는 값이 들어요. 더한 결과는 작아서 몇십 조각이면 충분해요.', { aqe: true }, '자동 조절(AQE) 켜기');
  if (j.files > 5000) say('주의', `작은 파일 ${j.files.toLocaleString()}개를 읽어요`, '읽는 시간보다 여는 시간이 길어요.', { files: 100 }, '먼저 큰 파일로 합쳐 두기');
  return out;
}
/** Spark 설정 봐주기 */
export function reviewSpark(input) {
  const j = { ...JOB, ...input }; if (j.what !== 'join') return reviewGroup(j);
  const r = runJob(j), out = [], say = (level, what, why, fix, doing) => out.push({ level, what, why, fix, doing }), last = r.stages.find(s => s.id === 'join'), fits = j.small * 4 <= j.mem * 1024 * 0.6;
  if (r.failed) say('위험', '메모리 부족으로 죽어요', `${r.failed} 퍼뜨리기는 작은 표를 모든 일꾼에게 통째로 나눠 주는 방법이라, 작을 때만 써요.`, { join: 'auto' }, 'Spark가 고르게 두기');
  if (last && last.most > last.mid * 4) say(j.salt < 16 || fits ? '위험' : '주의', '한 조각이 안 끝나서 모두 기다려요', `가운데 조각은 ${last.mid.toFixed(0)}초인데 가장 큰 조각은 ${last.most.toFixed(0)}초예요. 같은 키는 한 조각에 모이는데, 비회원처럼 한 키에 몰려 있어서예요. 일꾼을 늘려도 이 조각은 나눠지지 않아요.`, !j.aqe ? { aqe: true } : j.salt < 16 ? { salt: 16 } : fits ? { join: 'broadcast' } : null, !j.aqe ? '자동 조절(AQE) 켜기' : j.salt < 16 ? '키에 소금 뿌리기' : '작은 표를 퍼뜨리기');
  const splits = r.spill > 0 && runJob({ ...j, shuffle: finer(j.shuffle) }).spill < r.spill * 0.8;      // 한 키가 커서 넘치면 조각을 늘려도 그대로다
  if (r.spill > 0) say(r.spill > 2000 ? '위험' : '주의', '메모리에 다 못 들어가 디스크로 넘쳐요', `조각 하나가 ${Math.max(...last.mb).toFixed(0)}MB라 풀면 메모리보다 커요. 디스크에 썼다 읽느라 느려져요.`, last.most > last.mid * 4 && (!j.aqe || j.salt < 16 || fits) ? null : splits ? { shuffle: finer(j.shuffle) } : { mem: j.mem * 2 }, splits ? `조각을 ${finer(j.shuffle)}개로` : `코어마다 메모리를 ${j.mem * 2}GB로`);
  if (j.shuffle > 1000 && !j.aqe && r.kind !== 'broadcast') say('주의', '조각이 너무 잘아요', `조각 ${j.shuffle.toLocaleString()}개가 저마다 켜지고 꺼지는 값이 들어요. 저장하면 파일도 그만큼 늘어요. 조각 하나가 100~200MB쯤이면 좋아요.`, { shuffle: 200 }, '200개로');
  if (j.files > 5000) say('주의', `작은 파일 ${j.files.toLocaleString()}개를 읽어요`, `하나가 ${((12_000_000_000 / j.files) / 1e6).toFixed(1)}MB뿐이라, 읽는 시간보다 여는 시간이 길어요. 클라우드에서는 여는 횟수마다 돈도 들어요.`, { files: 100 }, '먼저 큰 파일로 합쳐 두기');
  if (r.size < 16 && r.files > 1000) say('위험', `저장하면 ${r.size < 1 ? '1MB도 안 되는' : `${r.size.toFixed(0)}MB짜리`} 파일이 ${r.files.toLocaleString()}개 생겨요`, '날짜별 폴더로 저장하면 조각마다 날짜마다 파일을 하나씩 열어요. 다음에 읽는 사람이 그만큼 느려져요.', { write: 'day' }, '저장하기 전에 날짜로 모으기');
  if (r.kind === 'shuffle' && j.small > 10 && j.small <= 200 && j.mem * 1024 * 0.6 > j.small * 4) say('제안', '작은 표를 퍼뜨리면 큰 표를 옮기지 않아도 돼요', `회원 표가 ${j.small}MB라 Spark의 기준(10MB)은 넘지만 메모리에는 들어가요. broadcast()로 알려 주면 주문 1억 줄을 서로 주고받는 일이 없어져요.`, { join: 'broadcast' }, '퍼뜨리기');
  const rank = { 위험: 0, 주의: 1, 제안: 2 }; return out.sort((a, b) => rank[a.level] - rank[b.level]);
}

const g = (r, id) => r.asks.find(a => a.id === id).grains;
/** 문제. kind: click이면 저장 순서, spark이면 나눠 하기. lock: 못 바꾸는 것 */
export const MISSIONS = [
  { id: 'support', kind: 'click', title: '고객 문의 화면이 느리다', ask: '한 회원의 지난 7일을 찾을 때 3묶음까지만 읽게 해 주세요.', start: { order: ['ts'] }, lock: ['skip', 'sum'], goal: r => g(r, 'user') <= 3, hint: '전화번호부에서 이름을 찾는 것과 같아요. 무엇으로 정렬되어 있어야 할까요?', why: '늘 거르는 칸이 앞에 있으면 그 회원의 줄이 한곳에 모여 있어요.' },
  { id: 'both', kind: 'click', title: '두 가지를 다 빠르게', ask: '아침 보고(어제 종류마다 몇 번)는 5묶음까지, 고객 문의(한 회원의 지난 7일)는 12묶음까지만 읽게 해 주세요.', start: { order: ['user_id', 'ts'] }, lock: ['skip', 'sum'], goal: r => g(r, 'yesterday') <= 5 && g(r, 'user') <= 12, hint: '하루를 먼저 모으고, 그 하루 안에서 다시 정렬해 보세요.', why: '정렬 순서는 하나뿐이라 모두에게 가장 좋을 수는 없어요. 날짜로 낮춰 앞에 두면 두 질문 모두 조금씩만 읽어요.' },
  { id: 'trap', kind: 'click', title: '날짜를 앞에 뒀는데 다 읽는다', ask: '날짜가 맨 앞인데도 어제 것을 세는 데 전부 읽어요. 5묶음까지만 읽게 해 주세요.', start: { order: ['day', 'user_id', 'ts'] }, lock: ['sum', 'by', 'skip'], goal: r => g(r, 'yesterday') <= 5, hint: '맨 뒤에 있는 것이 앞의 것을 가리고 있어요.', why: '정렬 키에 ts가 따로 있으면 ts 조건은 거기에만 걸려요. 뒤의 ts를 빼거나, 물을 때 toDate(ts) 조건을 함께 적어요. 이름난 회사의 예시에도 자주 나오는 순서라 더 조심해야 해요.' },
  { id: 'sales', kind: 'click', title: '나라별 매출 보고서', ask: '한국의 지난 30일 매출은 3묶음까지, 어제 종류마다 몇 번은 5묶음까지만 읽게 해 주세요.', start: { order: ['day', 'user_id'] }, lock: ['skip'], goal: r => g(r, 'sales') <= 3 && g(r, 'yesterday') <= 5, hint: '날마다 똑같이 더하는 것이라면, 미리 더해 둘 수도 있어요.', why: '자주 보는 숫자는 미리 더해 둔 작은 표(구체화 뷰)에서 읽어요. 100만 줄 대신 3천 줄도 안 읽어요. 대신 새 질문이 나오면 표를 다시 만들어야 해요.' },
  { id: 'needle', kind: 'click', title: '번호 하나를 찾는 데 다 읽는다', ask: '이벤트 번호로 찾을 때 10묶음까지, 어제 것을 셀 때도 5묶음까지만 읽게 해 주세요.', start: { order: ['day', 'user_id'] }, lock: ['sum'], goal: r => g(r, 'one') <= 10 && g(r, 'yesterday') <= 5, hint: '번호를 앞에 두면 다른 질문이 망가져요. 순서 말고 다른 도구가 있어요.', why: '건너뛰기 색인은 묶음마다 “이 번호는 없음”을 알려 줘요. 드문 값을 찾을 때만 써요. 가끔 있다고 잘못 말해서 몇 묶음은 헛읽어요.' },
  { id: 'disk', kind: 'click', title: '디스크를 줄여 달라', ask: '같은 100만 줄을 15.5MB 안에 담아 주세요. 한 줄도 지우면 안 돼요.', start: { order: ['event_id'] }, lock: ['skip', 'sum'], goal: r => r.total <= 15.5e6, hint: '비슷한 값이 이웃하면 잘 눌려요. 가장 덜 눌리는 큰 칸은 무엇일까요?', why: '같은 회원끼리 모이면 회원 번호 칸이 15분의 1로 줄어요. 저장 순서는 속도뿐 아니라 크기도 바꿔요.' },
  { id: 'merge', kind: 'merge', title: '취소한 주문이 되살아났다', ask: '주문 하나를 취소했는데, 같은 날을 다시 넣었더니 결제로 돌아갔어요. 다시 넣어도 FINAL로 본 매출이 진짜와 같게 해 주세요.', start: { version: false }, acts: ['load', 'cancel', 'again'], lock: [], goal: r => r.cfg.engine === 'replacing' && r.final.sum === r.truth.sum && r.final.n === r.truth.n && !r.unsure, hint: '둘 가운데 어느 줄이 더 새것인지 ClickHouse가 알 방법이 있어야 해요.', why: '버전이 없으면 나중에 넣은 것이 남아요. 바뀐 때를 버전으로 주면, 옛 값이 나중에 도착해도 새것이 이겨요.' },
  { id: 'lake', kind: 'lake', title: '파일을 다 열어 본다', ask: '한 회원의 지난 7일은 묶음 2개까지, 어제 것은 파일 1개만 열게 담아 주세요.', start: { sort: '', by: '', group: 100000 }, lock: [], goal: r => r.asks.find(a => a.id === 'user').read <= 2 && r.asks.find(a => a.id === 'yesterday').open <= 1 && r.files > 1, hint: '폴더가 날짜를 고르고, 파일 안의 순서가 회원을 골라요. 묶음 크기도 함께 보세요.', why: 'Parquet은 묶음마다 최솟값과 최댓값을 적어 둬요. 정렬해 담아야 그 폭이 좁아져서 건너뛸 수 있어요.' },
  { id: 'skew', kind: 'spark', title: '99%에서 멈춘 것 같다', ask: '비회원 주문이 30%예요. 거의 다 끝났는데 조각 하나가 안 끝나요. 가장 오래 걸리는 조각이 가운데 조각의 3배를 넘지 않게 해 주세요.', start: { hot: 0.3, aqe: false }, lock: ['hot', 'join', 'cores'], goal: r => !r.failed && r.stages.every(s => s.most <= s.mid * 3), hint: '코어를 늘려도 소용없어요. 큰 조각 하나를 여럿으로 나눌 방법을 찾아보세요.', why: '요즘 Spark는 큰 조각을 알아서 쪼개요(AQE). 그것으로 안 되는 경우, 예를 들어 묶어서 더할 때는 키에 소금을 뿌려 흩어 놓고 두 번에 나눠 더해요.' },
  { id: 'files', kind: 'spark', title: '다음 사람이 읽을 수가 없다', ask: '날짜별 폴더로 저장했더니 작은 파일이 수만 개예요. 파일을 200개 아래로 줄여 주세요.', start: {}, lock: ['days', 'cores'], goal: r => !r.failed && r.files <= 200, hint: '저장하기 직전에 같은 날짜끼리 한 조각에 모여 있으면 어떨까요?', why: 'partitionBy로 저장하기 전에 repartition(날짜)를 해요. 한 번 더 옮기는 값이 들지만, 읽는 사람은 늘 여럿이에요.' },
  { id: 'spill', kind: 'spark', title: '메모리가 모자라 디스크로 넘친다', ask: '조각을 20개로 줄였더니 느려졌어요. 넘치는 것이 없게 해 주세요.', start: { shuffle: 20, aqe: false }, lock: ['mem', 'cores', 'join'], goal: r => !r.failed && r.spill === 0, hint: '메모리를 늘릴 수 없다면, 한 번에 드는 양을 줄여야 해요.', why: '조각 하나의 크기는 전체 크기 ÷ 조각 수예요. 100~200MB쯤이 되게 정해요. AQE는 합치기는 해도, 고른 조각을 더 잘게 나누지는 않아요. 그래서 넉넉히 잡고 합치게 두는 편이 안전해요.' },
  { id: 'oom', kind: 'spark', title: '빠르게 하려다 죽었다', ask: '작은 표를 퍼뜨리면 빠르다고 해서 했더니 메모리 부족으로 죽어요. 죽지 않게 하고, 150초 안에 끝내 주세요.', start: { join: 'broadcast', small: 2000 }, lock: ['small', 'mem', 'cores'], goal: r => !r.failed && r.time <= 150, hint: '2GB짜리 표는 “작은 표”가 아니에요.', why: '퍼뜨린 표는 모든 일꾼이 메모리에 들고 있어요. 압축을 풀면 몇 배가 돼요. 수백 MB가 넘으면 하지 않아요.' },
  { id: 'fast', kind: 'spark', title: '반으로 줄이기', ask: '지금 113초쯤 걸려요. 일꾼을 늘리지 않고 70초 안에 끝내 주세요. 파일도 200개 아래여야 해요.', start: {}, lock: ['cores', 'mem', 'small', 'files', 'hot', 'days'], goal: r => !r.failed && r.time <= 70 && r.files <= 200, hint: '큰 표를 옮기지 않고 이을 방법이 있어요. 회원 표는 60MB예요.', why: '가장 빠른 셔플은 하지 않는 셔플이에요. 옮기는 양부터 보고, 그다음에 조각을 봐요.' },
  { id: 'group', kind: 'spark', title: '회원마다 순서대로 늘어놓기', ask: '회원마다 주문을 시간 순서로 늘어놓는 일이에요. 비회원이 30%라 메모리가 모자라 몇 분째 안 끝나요. 정말 필요했던 것은 회원마다의 주문 수였어요. 60초 안에 끝내 주세요.', start: { what: 'list', hot: 0.3 }, lock: ['hot', 'cores', 'mem', 'files', 'join', 'write', 'small'], goal: r => r.time <= 60, hint: '자동 조절도 소금도 안 들어요. 하는 일 자체를 바꿔 보세요.', why: '합계, 개수, 최댓값은 읽는 쪽에서 미리 줄여 보내서 몰리지 않아요. 목록이나 가운데 값은 다 모아야 해요. 가운데 값이 꼭 필요하면 어림값(approx_percentile)을 쓰고, 비회원은 따로 떼어 처리해요.' },
  { id: 'tiny', kind: 'spark', title: '12GB를 읽는 데 10분', ask: '원본이 작은 파일 5만 개예요. 180초 안에 끝내 주세요.', start: { files: 50000 }, lock: ['cores', 'mem', 'hot', 'days'], goal: r => !r.failed && r.time <= 180, hint: '읽는 단계의 조각이 몇 개인지 보세요.', why: '작은 파일은 만드는 쪽에서 고치는 것이 맞아요. 안 되면 하루에 한 번 합치는 일을 따로 둬요. Iceberg 같은 도구는 이 일을 명령 하나로 해 줘요.' },
];

export { runMerge };
/** 크기와 시간 셈 */
export function sizeBig({ perDay, bytes, days, squeeze, scan, batch, speed }) {
  const n = (x) => x.toLocaleString(undefined, { maximumFractionDigits: x < 10 ? 1 : 0 }), unit = (b) => { const u = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']; let i = 0, v = b; while (v >= 1000 && i < 5) { v /= 1000; i++; } return `${v >= 100 || !i ? Math.round(v) : v.toFixed(1)}${u[i]}`; }, long = (s) => (s < 1 ? '1초 안' : s < 90 ? `${n(s)}초` : s < 5400 ? `${n(s / 60)}분` : `${n(s / 3600)}시간`);
  const rows = perDay * days, raw = rows * bytes, disk = raw / squeeze, all = (rows * scan) / speed / 1e9, inserts = perDay / batch / 1440, tasks = Math.ceil((perDay * bytes) / (128 * 1024 * 1024));
  return [
    { name: '모두 쌓이면', value: `${n(rows)}줄, 디스크 ${unit(disk)}`, how: `하루 ${n(perDay)}줄 × ${n(days)}일 × ${n(bytes)}B ÷ 압축 ${n(squeeze)}배` },
    { name: '다 읽는 질문 하나', value: long(all), how: `${n(rows)}줄 × 읽는 칸 ${n(scan)}B ÷ 1초에 ${n(speed)}GB. 어제 것만 읽으면 ${long(all / days)}` },
    { name: '1분에 넣는 횟수', value: `${n(inserts)}번${inserts > 60 ? ' — 너무 잦아요' : ''}`, how: `하루 ${n(perDay)}줄 ÷ 한 번에 ${n(batch)}줄 ÷ 1,440분. ClickHouse에는 1초에 한 번을 넘기지 말고, 한 번에 많이 넣어요` },
    { name: 'Spark 조각', value: `하루치 ${n(tasks)}개`, how: `하루 ${unit(perDay * bytes)} ÷ 128MB. 코어가 16개면 ${n(Math.ceil(tasks / 16))}바퀴를 돌아요` },
    ...(raw < 100e9 ? [{ name: '잠깐', value: '아직 이 도구가 필요 없을 수 있어요', how: `압축하기 전으로도 ${unit(raw)}예요. PostgreSQL 한 대나 DuckDB로도 충분할 때가 많아요. 도구가 늘면 돌볼 것도 늘어요` }] : []),
  ];
}
