// 실시간 설정 봐주기, 크기 계산, 문제 (순수 함수, 모델 없음)
import { START, partitionOf, simulate } from './stream.js';

/** 컨슈머 하나가 1초에 처리하는 수 */
export const speedOf = (c) => 1000 / c.work;
const busiest = (c) => { const n = Array(c.partitions).fill(0); for (let i = 1; i <= 40; i++) n[partitionOf(`shop-${i}`, c.partitions)] += c.skew ? (i === 1 ? 0.7 + 0.3 / 40 : 0.3 / 40) : 1 / 40; return c.key === 'shop' ? Math.max(...n) : 1 / c.partitions; };

/** [{level, what, why, fix, doing}]. fix는 설정에 덮어쓸 값 */
export function reviewStream(input) {
  const c = { ...START, ...input }, out = [], say = (level, what, why, fix, doing) => out.push({ level, what, why, fix, doing }), working = Math.min(c.partitions, c.consumers), can = working * speedOf(c), hot = c.rate * busiest(c);
  if (c.sink !== 'tx' && c.commit === 'before') say('위험', '처리하기 전에 “다 읽었다”고 적어요', '처리하다 죽으면 그 묶음의 나머지는 아무도 다시 읽지 않아요. 오류도 남지 않고 매출만 조금 모자라요.', { commit: 'after' }, '처리한 뒤에 커밋하기');
  if (c.sink !== 'tx' && c.commit === 'auto') say('위험', '처리했는지 보지 않고 5초마다 저절로 커밋해요', '처리 중에 커밋된 뒤 죽으면 빠지고, 커밋되기 전에 죽으면 5초치가 겹쳐요. 어느 쪽일지 운에 달려요.', { commit: 'after' }, '처리한 뒤에 커밋하기');
  if (c.sink === 'append') say('위험', '같은 이벤트가 다시 오면 한 번 더 쌓여요', 'Kafka는 “적어도 한 번”이 기본이라 다시 오는 것은 사고가 아니라 늘 있는 일이에요. 받는 쪽이 이미 처리한 번호인지 봐야 해요.', { sink: 'upsert' }, '번호를 보고 두 번 세지 않기');
  if (c.key === 'none' && !c.guard) say('위험', '키가 없어서 한 주문의 일들이 여러 파티션에 흩어져요', '순서는 파티션 안에서만 지켜져요. 배송이 결제보다 먼저 처리되면, 끝난 주문이 “결제”로 되돌아가요.', { key: 'order' }, '주문 번호를 키로 쓰기');
  if (c.bad === 'stop') say('위험', '읽을 수 없는 메시지 하나가 파티션을 막아요', '죽고 다시 켜져도 같은 자리에서 또 죽어요. 뒤의 멀쩡한 주문까지 모두 기다려요. 죽을 때마다 줄을 다시 나누느라 다른 파티션도 느려져요.', { bad: 'dlq' }, '따로 모아 두고 지나가기');
  if (c.bad === 'skip') say('주의', '읽을 수 없는 메시지를 버리고 있어요', '왜 못 읽었는지, 몇 개였는지 나중에 알 길이 없어요. 고친 뒤 다시 넣을 수도 없어요.', { bad: 'dlq' }, '따로 모아 두기');
  if (c.from === 'direct') say('위험', 'DB에 저장하는 것과 Kafka로 보내는 것이 따로예요', '그 사이에 앱이 죽으면 주문은 있는데 Kafka에는 없어요. 순서를 바꿔 먼저 보내면, 이번에는 저장되지 않은 주문이 퍼져요.', { from: 'outbox' }, '보낼 것도 DB에 함께 저장하기 (아웃박스)');
  if (c.acks === '1') say('위험', '브로커 한 대만 받으면 “받았다”로 쳐요', '평소에는 티가 안 나요. 복사가 밀린 순간에 그 한 대가 죽으면, 보낸 쪽은 성공한 줄 아는데 데이터는 없어요. 진짜 Kafka 3대로 재 보니 2초 밀렸을 때 3만 건을 잃었어요.', { acks: 'all' }, '모든 복사본이 받아야 성공으로');
  else if (!c.idempotent) say('주의', '답이 안 와서 다시 보낸 것이 두 번 적힐 수 있어요', '네트워크가 끊겼다 이어질 때 생겨요. 켜 두면 브로커가 같은 것을 한 번만 적어요. 켜서 잃는 것은 거의 없어요.', { idempotent: true }, '두 번 적히지 않게 켜기');
  if (!c.named && c.consumers > 1) say('주의', '하나가 죽으면 나머지도 함께 멈춰요', `새 컨슈머가 들어올 때 모두 줄을 내려놓고 다시 나눠요. 죽은 것이 확인될 때까지 ${c.session}초쯤 아무도 시작하지 못해요. 이름표를 붙이면 돌아온 것을 알아보고 맡던 줄을 바로 돌려줘요.`, { named: true }, '이름표 붙이기');
  if (c.consumers > c.partitions) say('주의', `컨슈머 ${c.consumers - c.partitions}개가 놀아요`, `파티션 하나는 한 컨슈머만 읽어요. 파티션이 ${c.partitions}개면 일하는 것도 ${c.partitions}개까지예요. 다만 하나가 죽었을 때 바로 이어받는 예비가 되기도 해요.`, c.rate > can ? { partitions: c.consumers } : null, '파티션 늘리기');
  if (c.rate > can) { const need = Math.min(12, Math.ceil((c.rate * 1.5) / speedOf(c))); say('위험', `들어오는 만큼 처리하지 못해요 (초당 ${c.rate}건, 처리는 ${Math.floor(can)}건)`, '밀린 양이 끝없이 늘어요. 보관 기간이 지나면 읽지 못한 것이 지워져요.', { partitions: Math.max(c.partitions, need), consumers: Math.max(c.consumers, need) }, `파티션과 컨슈머를 ${need}개로`); }
  else if (c.key === 'shop' && c.skew && hot > speedOf(c)) say('위험', '큰 가게 하나가 파티션 하나에 몰려요', `한 파티션에 초당 ${hot.toFixed(0)}건이 오는데 컨슈머 하나는 ${Math.floor(speedOf(c))}건을 처리해요. 컨슈머를 늘려도 한 파티션은 나눌 수 없어요.`, { key: 'order' }, '더 잘게 나뉘는 키 쓰기');
  else if (c.rate > can / 1.3) say('주의', '여유가 거의 없어요', `한 번 밀리면 따라잡는 데 오래 걸려요. 하나가 ${c.session}초만 멈춰도 티가 나요. 보통 평소의 1.5배는 처리할 수 있게 둬요.`, { partitions: Math.min(12, Math.ceil(working * 1.5)), consumers: Math.min(12, Math.ceil(working * 1.5)) }, '1.5배로 늘리기');
  if (c.time === 'process') say(c.late ? '위험' : '주의', '받은 때로 시간을 나눠요', '전화기가 지하에 있다가 나오면 아까 한 결제가 지금 와요. 받은 때로 세면 그 매출이 엉뚱한 시간에 들어가요. 컨슈머가 밀렸을 때도 마찬가지예요.', { time: 'event' }, '일어난 때로 나누기');
  else if (c.late && c.wait < 60) say('주의', `늦게 온 것을 ${c.wait}초까지만 기다려요`, '그보다 늦게 온 결제는 시간대별 매출에서 빠져요. 길게 기다리면 정확하지만 숫자가 늦게 나와요. 둘 다 가질 수는 없어요.', { wait: 60 }, '60초 기다리기');
  const rank = { 위험: 0, 주의: 1 }; return out.sort((a, b) => rank[a.level] - rank[b.level]);
}

const won = (n) => `${Math.abs(n).toLocaleString()}원`;
/** 돌려 본 결과를 말로: [{bad, text}] */
export function tellStream(r) {
  const out = [], say = (bad, text) => out.push({ bad, text }), diff = r.sum - r.truth, pay = r.counted;
  if (r.stuck) say(true, `파티션이 막혀서 ${r.waiting.toLocaleString()}건이 처리되지 못하고 남았어요. 컨슈머는 ${r.crashes}번 죽었다 켜졌어요.`);
  say(diff !== 0, diff ? `매출이 진짜보다 ${won(diff)} ${diff > 0 ? '많아요' : '모자라요'}.` : '매출이 진짜와 같아요.');
  if (pay) say(true, `결제 ${pay}건이 두 번 세어졌어요.`);
  if (r.again && !pay) say(false, `${r.again}건이 다시 왔지만 ${r.cfg.sink === 'append' ? '결제가 아니라서 매출은 그대로예요. 운이 좋았어요' : '한 번만 셌어요'}.`);
  if (r.lost) say(true, `${r.lost}건이 사라졌어요${r.lostInBroker ? '. 보낸 쪽은 성공한 줄 알아요' : r.lostInApp ? '. 앱의 DB에는 있는데 Kafka로는 가지 않았어요' : ''}.`);
  if (r.wrong && !r.stuck) say(true, `주문 ${r.wrong}개의 마지막 상태가 틀려요.`);
  if (r.dead) say(false, `읽을 수 없는 ${r.dead}건은 따로 모아 뒀어요.`); if (r.skipped) say(true, `읽을 수 없는 ${r.skipped}건을 버렸어요.`);
  if (r.dropped) say(true, `늦게 온 결제 ${r.dropped}건이 시간대별 매출에서 빠졌어요.`);
  const off = r.windows.filter(w => w.got !== w.right).length; if (off && !r.dropped && !diff && !r.stuck) say(true, `시간대별 매출 ${r.windows.length}칸 가운데 ${off}칸이 틀려요. 다 더하면 맞아서 더 찾기 어려워요.`);
  say(r.slowest > 15, `가장 오래 기다린 주문은 ${r.slowest}초, 가장 많이 밀렸을 때 ${r.peak.toLocaleString()}건이었어요.`);
  return out;
}

/** 크기 셈. → [{name, value, how}] */
export function sizeUp({ perDay, peak, bytes, days, copies, work, down }) {
  const avg = perDay / 86400, top = avg * peak, one = 1000 / work, parts = Math.max(1, Math.ceil((top * 1.5) / one)), disk = perDay * bytes * days * copies, unit = (b) => { const u = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']; let i = 0, v = b; while (v >= 1000 && i < 5) { v /= 1000; i++; } return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)}${u[i]}`; }, n = (x) => x.toLocaleString(undefined, { maximumFractionDigits: x < 10 ? 1 : 0 }), behind = avg * down * 60, catchUp = behind / (parts * one - avg);
  return [
    { name: '들어오는 속도', value: `초당 ${n(avg)}건, 몰릴 때 ${n(top)}건`, how: `하루 ${n(perDay)}건 ÷ 86,400초, 몰릴 때는 ×${peak}` },
    { name: '필요한 파티션', value: `${n(parts)}개`, how: `몰릴 때 ${n(top)}건 × 여유 1.5 ÷ 컨슈머 하나가 처리하는 ${n(one)}건` },
    { name: '디스크', value: unit(disk), how: `${n(perDay)}건 × ${n(bytes)}B × ${days}일 × 복사본 ${copies}개 (압축 전)` },
    { name: `${down}분 멈췄다 켜면`, value: `${n(behind)}건 밀리고 ${catchUp < 90 ? `${Math.ceil(catchUp)}초` : catchUp < 5400 ? `${n(catchUp / 60)}분` : `${n(catchUp / 3600)}시간`} 만에 따라잡아요`, how: `밀린 ${n(behind)}건 ÷ (처리 ${n(parts * one)}건 − 계속 들어오는 ${n(avg)}건)` },
    ...(parts > 100 ? [{ name: '잠깐', value: '파티션이 너무 많아요', how: '하나하나 처리하는 대신 묶어서 저장해 한 건에 드는 시간을 줄이는 것이 먼저예요' }] : []),
  ];
}

const clean = (r) => r.sum === r.truth && !r.wrong && !r.lost && !r.stuck;
/** 문제: 망가진 설정에서 시작해 목표를 이룬다. lock은 못 바꾸는 것 */
export const MISSIONS = [
  { id: 'twice', title: '매출이 두 번 세어졌다', ask: '컨슈머가 죽었다 켜진 뒤 매출이 진짜보다 많아졌어요. 죽더라도 매출이 맞게 해 주세요.', start: { incident: 'kill', commit: 'auto' }, lock: ['incident'], goal: r => clean(r), hint: '다시 오는 것을 막기보다, 다시 와도 괜찮게 만드는 쪽이 쉬워요.', why: '다시 읽는 것은 막을 수 없어요. 그래서 “적어도 한 번 읽기 + 이미 처리한 번호는 건너뛰기”가 가장 널리 쓰여요.' },
  { id: 'lost', title: '아무 오류 없이 주문이 사라졌다', ask: '컨슈머가 죽은 날마다 매출이 조금씩 모자라요. 기록에는 오류가 없어요.', start: { incident: 'kill', commit: 'before', sink: 'upsert' }, lock: ['incident', 'sink'], goal: r => clean(r), hint: '“다 읽었다”를 언제 적는지 보세요.', why: '처리하기 전에 커밋하면, 죽은 순간 손에 들고 있던 것은 아무도 다시 읽지 않아요.' },
  { id: 'order', title: '배송된 주문이 “결제”로 돌아갔다', ask: '매출은 맞는데 주문의 마지막 상태가 틀려요. 상태를 바로잡아 주세요.', start: { key: 'none', sink: 'upsert' }, lock: ['rate', 'work'], goal: r => clean(r), hint: '순서는 어디 안에서만 지켜질까요?', why: '순서는 파티션 안에서만 지켜져요. 순서가 중요한 것끼리 같은 키를 주거나, 더 새것일 때만 덮어써요.' },
  { id: 'slow', title: '밀린 양이 끝없이 늘어난다', ask: '처리에 0.2초가 걸리는 일이에요. 15초 넘게 기다리는 주문이 없게 해 주세요.', start: { work: 200, sink: 'upsert' }, lock: ['rate', 'work'], goal: r => clean(r) && r.slowest <= 15, hint: '컨슈머만 늘려 보고, 왜 그대로인지 보세요.', why: '컨슈머는 파티션 수까지만 일해요. 둘을 함께 늘려야 해요. 파티션은 나중에 늘리면 같은 키가 다른 곳으로 가서 순서가 깨질 수 있으니, 처음에 넉넉히 잡아요.' },
  { id: 'hot', title: '컨슈머를 늘려도 한 곳만 밀린다', ask: '가게마다 모으려고 가게 번호를 키로 썼는데, 큰 가게가 전체의 70%예요. 15초 넘게 기다리는 주문이 없게 해 주세요.', start: { key: 'shop', skew: true, work: 120, sink: 'upsert', partitions: 6, consumers: 6 }, lock: ['rate', 'work', 'skew'], goal: r => clean(r) && r.slowest <= 15, hint: '파티션마다 쌓인 수를 보세요.', why: '한 파티션은 둘이 나눠 읽을 수 없어요. 키를 고를 때는 순서가 필요한 가장 작은 단위를 고르세요.' },
  { id: 'poison', title: '메시지 하나 때문에 다 멈췄다', ask: '앱이 새 판으로 바뀌면서 모양이 다른 메시지가 하나 왔어요. 나머지는 흐르게 하고, 그 하나도 잃지 마세요.', start: { incident: 'poison', sink: 'upsert' }, lock: ['incident'], goal: r => clean(r) && r.dead === 1, hint: '버리지도, 막히지도 않는 길이 있어요.', why: '따로 모으는 토픽을 DLQ라고 불러요. 쌓이면 알림이 가게 하고, 고친 뒤 다시 넣어요.' },
  { id: 'broker', title: '보냈다는데 없다', ask: '브로커 한 대가 죽은 뒤, 보낸 쪽 기록에는 있는데 어디에도 없는 주문이 생겼어요.', start: { incident: 'leader', acks: '1', idempotent: false, sink: 'upsert' }, lock: ['incident'], goal: r => clean(r) && !r.lostInBroker, hint: '“받았다”는 말을 누가 하는지 보세요.', why: 'acks=all과 min.insync.replicas=2를 함께 써요. 하나만 쓰면 복사본이 하나뿐일 때도 성공이라고 해요.' },
  { id: 'dual', title: '주문은 있는데 매출에는 없다', ask: '앱을 배포한 날마다 몇 건이 어긋나요. 앱의 DB에는 주문이 있는데 Kafka에는 흔적이 없어요.', start: { incident: 'app', sink: 'upsert' }, lock: ['incident'], goal: r => clean(r), hint: '두 곳에 따로 쓰면 그 사이에서 죽을 수 있어요. 한 번에 쓸 수 있는 곳은 어디일까요?', why: '주문과 “보낼 것”을 한 거래로 DB에 저장하고, 다른 프로그램이 옮겨요. 아웃박스라고 불러요. 옮기다 죽으면 다시 보내므로, 받는 쪽은 번호로 걸러야 해요.' },
  { id: 'grow', title: '파티션을 늘린 날 상태가 꼬였다', ask: '밀려서 파티션을 두 배로 늘렸더니, 그 무렵의 주문 몇 개가 옛 상태로 돌아갔어요. 상태가 맞게 해 주세요.', start: { incident: 'grow', sink: 'upsert', work: 200 }, lock: ['incident', 'rate', 'work', 'partitions'], goal: r => clean(r), hint: '파티션 수가 바뀌면 같은 주문이 다른 줄에 서요. 순서가 뒤바뀌어 와도 괜찮으려면?', why: '파티션 고르기는 “키를 파티션 수로 나눈 나머지”라서, 수가 바뀌면 자리도 바뀌어요. 게다가 보내는 쪽은 5분에 한 번쯤만 파티션 수를 다시 봐서, 늘린 직후가 아니라 몇 분 뒤에 꼬여요. 그래서 처음에 넉넉히 잡고, 더 새것일 때만 덮어쓰게 해 두면 안전해요.' },
  { id: 'late', title: '지하철에서 한 결제', ask: '전화기가 지하에 있다가 1분 뒤에야 보내는 결제가 있어요. 시간대별 매출이 모두 맞게 해 주세요.', start: { late: true, time: 'process', sink: 'upsert', wait: 10 }, lock: ['late'], goal: r => clean(r) && r.windows.every(w => w.got === w.right), hint: '바꿀 것이 둘이에요. 시간을 무엇으로 나누나, 얼마나 기다리나.', why: '일어난 때로 나누고, 늦은 것을 기다려요. 기다리는 만큼 숫자가 늦게 나오니, 얼마나 늦게 오는지 먼저 재 보고 정해요.' },
  { id: 'burst', title: '할인 행사로 다섯 배가 몰렸다', ask: '20초 동안 주문이 다섯 배로 와요. 행사가 끝나고도 밀려 있으면 안 돼요. 가장 오래 기다린 주문이 20초를 넘지 않게 해 주세요.', start: { incident: 'burst', work: 100, sink: 'upsert' }, lock: ['incident', 'rate', 'work'], goal: r => clean(r) && r.slowest <= 20, hint: '몰리는 동안을 다 처리할 필요는 없어요. 얼마나 밀려도 되는지로 셈해 보세요.', why: 'Kafka는 몰린 것을 잠깐 받아 두는 그릇이기도 해요. 그래서 가장 몰릴 때만큼 다 갖출 필요는 없어요.' },
  { id: 'all', title: '모두 지키기', ask: '컨슈머가 죽어도 매출과 상태가 맞고, 모양이 이상한 것도 잃지 않고, 브로커가 죽어도 안전한 설정을 만드세요. 오른쪽의 짚어 주는 말이 “위험”도 “주의”도 없어야 해요.', start: { incident: 'kill', from: 'direct', key: 'none', commit: 'auto', bad: 'skip', acks: '1', idempotent: false, time: 'process' }, lock: ['incident', 'rate', 'work'], goal: r => clean(r) && !reviewStream(r.cfg).length, hint: '짚어 주는 말을 위에서부터 하나씩 고쳐 보세요.', why: '실무에서 처음 만들 때 이 설정에서 시작하면 돼요.' },
];
export const tryMission = (m, cfg) => { const r = simulate({ ...START, ...m.start, ...cfg, ...Object.fromEntries(m.lock.map(k => [k, m.start[k] ?? START[k]])) }); return { ok: !!m.goal(r), r }; };
