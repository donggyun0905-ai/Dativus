// 배포 연습장: Terraform이 무엇을 고치고 무엇을 새로 만드나, 비용, 봐주기, 문제 (순수 함수)
import { CLOUD } from './cloudCode.js';
import { DEPLOY, runDeploy } from './deploySim.js';
import { reviewRestore, runRestore } from './drills.js';

/** 진짜 Terraform 1.14 + AWS 공급자 6으로 하나씩 바꿔 계획을 세운 결과. kind: update(그대로 두고 고침) | replace(지우고 새로 만듦) */
export const CHANGES = [
  { id: 'db_class', say: 'DB를 더 큰 것으로', line: '~ instance_class = "db.t4g.micro" -> "db.t4g.medium"', main: 'aws_db_instance.main', kind: 'update', lost: false, why: '데이터는 그대로예요. 다만 바뀌는 몇 분 동안 DB가 멈춰요. 사람이 적은 때에 하세요.' },
  { id: 'db_gb', say: 'DB 디스크를 20GB에서 50GB로', line: '~ allocated_storage = 20 -> 50', main: 'aws_db_instance.main', kind: 'update', lost: false, why: '멈추지 않고 늘어나요. 하지만 다시 줄일 수는 없어요.' },
  { id: 'db_encrypt', say: 'DB 암호화를 켜거나 끄기', line: '~ storage_encrypted = false -> true # forces replacement', main: 'aws_db_instance.main', kind: 'replace', lost: true, others: 3, why: '암호화는 만들 때만 정할 수 있어요. 바꾸면 DB를 지우고 빈 것을 새로 만들어요. 스냅샷을 암호화해서 복사한 뒤 그것으로 새 DB를 만들어 옮겨야 해요.' },
  { id: 'db_name', say: '첫 데이터베이스의 이름 바꾸기', line: '~ db_name = "shop" -> "store" # forces replacement', main: 'aws_db_instance.main', kind: 'replace', lost: true, others: 3, why: '이름표처럼 보이지만, 만들 때만 쓰는 값이라 바꾸면 DB째 새로 만들어요. 이름은 DB 안에서 SQL로 바꾸거나 그대로 두세요.' },
  { id: 'db_user', say: 'DB 관리자 이름 바꾸기', line: '~ username = "app" -> "admin1" # forces replacement', main: 'aws_db_instance.main', kind: 'replace', lost: true, others: 3, why: '관리자 이름도 만들 때만 정해져요. 새 사용자가 필요하면 DB 안에서 만드세요.' },
  { id: 'db_multi', say: 'DB를 두 곳에 두기 (Multi-AZ)', line: '~ multi_az = false -> true', main: 'aws_db_instance.main', kind: 'update', lost: false, why: '데이터는 그대로고 거의 멈추지 않아요. 대신 값이 두 배예요.' },
  { id: 'bucket', say: '버킷 이름 바꾸기', line: '~ bucket = "shop-lake-…" -> "shop-raw-…" # forces replacement', main: 'aws_s3_bucket.lake', kind: 'replace', lost: true, others: 6, why: '버킷 이름은 바꿀 수 없어서 지우고 새로 만들어요. 안에 파일이 있으면 지우다가 멈추고, force_destroy를 켜 뒀다면 파일까지 지워져요. 새 버킷을 따로 만들고 옮긴 뒤 옛것을 지우세요.' },
  { id: 'versioning', say: '버킷의 옛 버전 보관 끄기', line: '~ status = "Enabled" -> "Suspended"', main: 'aws_s3_bucket_versioning.lake', kind: 'update', lost: false, why: '지금 있는 것은 남아요. 이제부터 덮어쓰거나 지운 것은 되살릴 수 없어요.' },
  { id: 'name', say: '프로젝트 이름(name) 바꾸기', line: '~ default = "shop" -> "store"', main: 'aws_s3_bucket.lake', kind: 'replace', lost: true, others: 16, why: '이름 하나가 거의 모든 것의 이름에 들어가 있어요. 버킷을 비롯한 17가지를 새로 만들어요. 한 줄 바꾼 것이 가장 크게 번지는 경우예요.' },
  { id: 'image', say: '작업의 이미지를 새 판으로', line: '~ image = "python:3.12-slim" -> "python:3.13-slim" # forces replacement', main: 'aws_ecs_task_definition.daily', kind: 'replace', lost: false, others: 2, why: '새로 만든다고 나오지만 걱정하지 않아도 돼요. 작업 정의는 고칠 수 없고 새 번호로 쌓이는 것이라, 이렇게 바뀌는 것이 정상이에요.' },
  { id: 'schedule', say: '도는 시각을 6시에서 7시로', line: '~ schedule_expression = "cron(0 6 …)" -> "cron(0 7 …)"', main: 'aws_scheduler_schedule.daily', kind: 'update', lost: false, why: '예약만 바뀌어요.' },
  { id: 'logs', say: '기록 보관을 30일에서 14일로', line: '~ retention_in_days = 30 -> 14', main: 'aws_cloudwatch_log_group.job', kind: 'update', lost: false, why: '고치기지만, 14일보다 오래된 기록은 곧 지워져요. “고치기”라고 늘 안전한 것은 아니에요.' },
];

/** AWS가 공개한 서울 리전 가격 (달러). 2026년 12월에 받은 것 */
export const PRICE = { at: '2026-12-24', db: { 'db.t4g.micro': [0.025, 0.051], 'db.t4g.medium': [0.102, 0.203], 'db.m7g.large': [0.2344, 0.4688] }, dbGb: [0.131, 0.262], s3: 0.025, vcpu: 0.04656, gb: 0.00511, nat: 0.059, natGb: 0.059, out: 0.126, outFree: 100, secret: 0.4, logGb: 0.76, mwaa: 0.563597, athenaTb: 5 };
const H = 730;
/** 한 달 비용 → {total, rows: [{name, usd, how}]} use: {lakeGb, logGb, natGb, outGb, scanTb, airflow} */
export function costOf(input, use) {
  const c = { ...CLOUD, ...input }, u = { lakeGb: 100, logGb: 1, natGb: 20, outGb: 10, scanTb: 0, airflow: false, ...use }, i = c.multi ? 1 : 0, n = (x) => x.toLocaleString(undefined, { maximumFractionDigits: 5 }), rows = [], add = (name, usd, how) => rows.push({ name, usd, how }), hours = (c.runs * c.minutes * 30.4) / 60;
  add('DB 서버', PRICE.db[c.dbClass][i] * H, `시간당 $${n(PRICE.db[c.dbClass][i])} × 730시간${c.multi ? ' (두 곳)' : ''}. 안 써도 켜져 있으면 나가요`); add('DB 디스크', c.dbGb * PRICE.dbGb[i], `${c.dbGb}GB × $${n(PRICE.dbGb[i])}`); add('S3에 쌓인 것', u.lakeGb * PRICE.s3, `${n(u.lakeGb)}GB × $${PRICE.s3}`);
  add('날마다 도는 작업', hours * (c.cpu * PRICE.vcpu + c.mem * PRICE.gb), `한 달 ${n(Math.round(hours * 10) / 10)}시간 × (CPU ${c.cpu} × $${PRICE.vcpu} + 메모리 ${c.mem}GB × $${PRICE.gb})`);
  if (c.nat) add('NAT 게이트웨이', PRICE.nat * H + u.natGb * PRICE.natGb, `시간당 $${PRICE.nat} × 730시간 + 지나간 ${n(u.natGb)}GB × $${PRICE.natGb}`); if (c.secrets === 'managed') add('비밀번호 보관', PRICE.secret, 'Secrets Manager 하나'); add('기록(로그)', u.logGb * PRICE.logGb, `${n(u.logGb)}GB × $${PRICE.logGb}`);
  if (u.outGb) add('바깥으로 내보낸 것', Math.max(0, u.outGb - PRICE.outFree) * PRICE.out, `${n(u.outGb)}GB 가운데 100GB까지는 무료, 넘으면 GB당 $${PRICE.out}`); if (u.scanTb) add('Athena로 물어본 것', u.scanTb * PRICE.athenaTb, `읽은 ${n(u.scanTb)}TB × $${PRICE.athenaTb}`); if (u.airflow) add('관리형 Airflow (가장 작은 것)', PRICE.mwaa * H, `시간당 $${n(PRICE.mwaa)} × 730시간. 작업이 하나도 없어도 나가요`);
  return { total: rows.reduce((a, r) => a + r.usd, 0), rows: rows.sort((a, b) => b.usd - a.usd) };
}

/** 인프라 설정 봐주기 */
export function reviewCloud(input) {
  const c = { ...CLOUD, ...input }, out = [], say = (level, what, why, fix, doing) => out.push({ level, what, why, fix, doing });
  if (c.publicDb) say('위험', 'DB가 온 세상에 열려 있어요', '인터넷에 열린 DB에는 몇 분 안에 비밀번호를 찍어 보는 접속이 와요. 안에서만 닿게 하고, 사람은 VPN이나 세션 연결로 들어가세요.', { publicDb: false }, '안에서만 닿게');
  if (c.publicLake) say('위험', '버킷을 누구나 볼 수 있게 열 수 있어요', '고객 자료가 통째로 새어 나가는 사고가 가장 많이 나는 곳이에요. 공개 막기를 켜 두면, 실수로 공개 정책을 붙여도 막아 줘요.', { publicLake: false }, '공개 막기');
  if (c.secrets === 'code') say('위험', '비밀번호가 코드에 있어요', '저장소에 한 번 들어가면 지워도 기록에 남아요. Terraform의 장부에도 그대로 적혀요.', { secrets: 'managed' }, 'AWS가 만들고 보관하게');
  if (!c.protect) say('위험', '실수로 지워지는 것을 막지 않아요', 'terraform destroy 한 번이나 잘못 바꾼 한 줄로 DB와 버킷이 사라져요. 보호를 켜면 지우는 계획이 나올 때 멈춰요.', { protect: true }, '지우기 보호 켜기');
  if (c.backup < 7) say(c.backup ? '주의' : '위험', c.backup ? `백업이 ${c.backup}일치뿐이에요` : '백업이 꺼져 있어요', c.backup ? '금요일 밤에 망가진 것을 월요일에 알면 이미 늦어요.' : '되돌릴 곳이 없어요. 잘못 돌린 UPDATE 하나로 끝나요.', { backup: 7 }, '7일로');
  if (c.state === 'local') say('위험', 'Terraform의 장부가 내 컴퓨터에만 있어요', '잃어버리면 이미 만든 것을 Terraform이 몰라서 또 만들려고 해요. 둘이 동시에 고치면 서로의 것을 지워요.', { state: 's3' }, '함께 쓰는 곳에 잠금과 함께');
  if (!c.encrypted) say('주의', 'DB 디스크가 암호화되어 있지 않아요', '값은 같은데 나중에 켜려면 DB를 새로 만들어 옮겨야 해요. 처음에 켜세요.', { encrypted: true }, '암호화 켜기');
  if (!c.versioning) say('주의', '덮어쓴 파일을 되살릴 수 없어요', '잘못된 작업이 어제 파일을 덮어쓰면 끝이에요. 옛 버전은 30일 뒤 지우게 해 뒀으니 많이 들지 않아요.', { versioning: true }, '옛 버전 보관');
  if (c.nat && c.runs * c.minutes < 720) say('제안', '하루 몇 분을 위해 NAT를 종일 켜 두고 있어요', `NAT 게이트웨이는 켜 두기만 해도 한 달 $${Math.round(PRICE.nat * H)}예요. 작업에 잠깐 공인 주소를 주고 들어오는 문은 막아 두는 방법이 더 싸요.`, { nat: false }, 'NAT 빼기');
  const rank = { 위험: 0, 주의: 1, 제안: 2 }; return out.sort((a, b) => rank[a.level] - rank[b.level]);
}
/** 배포 설정 봐주기 */
export function reviewDeploy(input) {
  const c = { ...DEPLOY, ...input }, out = [], say = (level, what, why, fix, doing) => out.push({ level, what, why, fix, doing });
  if (c.db === 'rename') say('위험', '칸 이름을 한 번에 바꾸면 되돌릴 수 없어요', '바뀌는 순간 옛 판은 옛 이름을 찾다가 오류가 나요. 새 판에 문제가 있어 되돌리면, 돌아간 옛 판도 오류예요. 새 칸을 더하고, 둘 다 쓰고, 다 옮긴 뒤에 옛 칸을 빼세요.', { db: 'steps' }, '세 번에 나눠 바꾸기');
  if (c.how === 'all') say('위험', '바꾸는 동안 서비스가 멈춰요', `서버를 모두 껐다 켜느라 ${c.boot}초쯤 아무도 못 써요. 켜지지 않는 판이면 되돌릴 때까지 계속 멈춰요.`, { how: 'rolling' }, '하나씩 바꾸기');
  if (!c.ready) say('위험', '준비됐는지 보지 않고 요청을 보내요', '프로세스가 떠 있는 것과 일할 준비가 된 것은 달라요. DB에 이어졌는지까지 답하는 주소(/ready)를 만들고, 그것이 맞다고 할 때만 요청을 보내세요.', { ready: true }, '준비 확인 켜기');
  if (c.watch === 'none') say('위험', '오류가 늘어도 아무도 몰라요', '손님의 문의로 알게 되면 보통 15분이 넘게 걸려요. 오류 비율이 넘으면 저절로 되돌리게 하세요.', { watch: 'alarm' }, '저절로 되돌리기');
  if (c.how === 'canary' && c.bake < 10) say('주의', '너무 빨리 모두에게 보내요', '몇 분만 보면 천천히 나타나는 문제를 놓쳐요. 기억이 조금씩 새는 문제는 10분 넘게 지나야 보여요.', { bake: 15 }, '15분 지켜보기');
  if (c.how === 'canary' && c.share > 20) say('주의', `처음부터 ${c.share}%는 많아요`, '먼저 보내는 까닭은 틀려도 적은 사람만 겪게 하려는 것이에요.', { share: 5 }, '5%로');
  const rank = { 위험: 0, 주의: 1 }; return out.sort((a, b) => rank[a.level] - rank[b.level]);
}

const safe = (r) => !r.still;
/** 문제. kind: deploy | cloud | plan(고르기) */
export const MISSIONS = [
  { id: 'down', kind: 'deploy', title: '배포할 때마다 20초씩 멈춘다', ask: '새 판은 멀쩡한데 배포할 때마다 1,000명쯤이 오류를 봐요. 오류를 0으로 만들어 주세요.', start: { how: 'all', ready: false }, lock: ['bad', 'db'], goal: r => r.failed === 0 && r.end === 'done', hint: '바꾸는 방법과, 언제 요청을 보내는지 두 가지를 보세요.', why: '하나씩 바꾸더라도 준비를 확인하지 않으면 켜지는 중인 서버로 요청이 가요. 둘은 늘 함께 써요.' },
  { id: 'crash', kind: 'deploy', title: '켜지지 않는 판이 나갔다', ask: '설정을 빠뜨려서 새 판이 켜지지 않아요. 그래도 손님은 아무 일도 못 느끼게 해 주세요.', start: { how: 'rolling', ready: false, watch: 'none', bad: 'crash' }, lock: ['bad', 'db', 'watch'], goal: r => r.failed === 0, hint: '알림을 켤 수 없다면, 처음부터 요청이 안 가게 해야 해요.', why: '준비 확인이 있으면 첫 서버가 준비되지 않아 거기서 멈춰요. 나머지 옛 서버가 계속 일해요.' },
  { id: 'bug', kind: 'deploy', title: '시험은 통과했는데 오류가 난다', ask: '열에 둘이 오류 나는 판이에요. 오류를 겪는 요청을 100건 아래로 막아 주세요.', start: { how: 'blue', watch: 'none', bad: 'bug' }, lock: ['bad', 'db'], goal: r => r.failed < 100 && safe(r), hint: '모두에게 한 번에 보내지 말고, 보고 있다가 되돌려야 해요.', why: '시험으로 못 잡는 문제는 늘 있어요. 그래서 조금만 먼저 보내고, 숫자가 나빠지면 저절로 되돌려요.' },
  { id: 'slow', kind: 'deploy', title: '10분 뒤부터 죽어 간다', ask: '기억(메모리)이 조금씩 새는 판이에요. 처음 10분은 멀쩡해요. 오류를 200건 아래로 막아 주세요.', start: { how: 'canary', share: 5, bake: 5, bad: 'slow' }, lock: ['bad', 'db'], goal: r => r.failed < 200 && safe(r), hint: '얼마나 오래 지켜보고 나서 모두에게 보내나요?', why: '지켜보는 시간은 문제가 드러나는 시간보다 길어야 해요. 하루에 한 번만 도는 일의 문제는 하루를 봐야 보여요.' },
  { id: 'rename', kind: 'deploy', title: '되돌렸는데도 오류가 난다', ask: '칸 이름을 바꾼 판에 문제가 있어서 되돌렸더니 옛 판도 오류예요. 되돌린 뒤 오류가 없게 하고, 모두 200건 아래로 막아 주세요.', start: { how: 'canary', bad: 'bug', db: 'rename' }, lock: ['bad'], goal: r => r.failed < 200 && safe(r) && r.cfg.db !== 'none' && r.cfg.db !== 'add', hint: 'DB를 바꾸는 것과 코드를 바꾸는 것이 한 번에 일어나면 안 돼요. 그래도 이름은 바꿔야 해요.', why: '더하고 → 둘 다 쓰고 → 옮기고 → 옛것을 빼요. 어느 순간에 되돌려도 앞뒤의 판이 모두 돌아가요.' },
  { id: 'open', kind: 'cloud', title: '보안 점검에 걸렸다', ask: '점검표의 “위험”과 “주의”를 모두 없애 주세요. 한 달 비용은 $30을 넘으면 안 돼요.', start: { publicDb: true, publicLake: true, secrets: 'code', protect: false, state: 'local', backup: 0, versioning: false, encrypted: false }, lock: ['dbClass'], goal: r => !reviewCloud(r.cfg).some(x => x.level !== '제안') && r.total <= 30, hint: '오른쪽의 짚어 주는 말을 위에서부터 고치세요.', why: '대부분은 돈이 들지 않는 설정이에요. 처음에 켜 두는 것이 나중에 고치는 것보다 훨씬 쉬워요.' },
  { id: 'bill', kind: 'cloud', title: '아무도 안 쓰는데 한 달 $200', ask: '하루 20분 도는 작업 하나뿐인데 청구서가 $200이 넘어요. DB 크기를 쓸 만한 만큼 두고 $30 아래로 줄여 주세요. 위험한 설정은 만들지 마세요.', start: { dbClass: 'db.t4g.medium', multi: true, nat: true, dbGb: 50 }, lock: ['runs', 'minutes', 'cpu', 'mem'], goal: r => r.total <= 30 && !reviewCloud(r.cfg).some(x => x.level === '위험'), hint: '켜 두기만 해도 나가는 것부터 보세요. 디스크는 이미 늘린 것을 줄일 수 없지만, 여기서는 처음부터 정하는 것이에요.', why: '클라우드 비용의 대부분은 “쓴 만큼”이 아니라 “켜 둔 만큼”이에요. 켜 둔 채 잊은 것을 찾는 일이 첫 번째예요.' },
  { id: 'oops', kind: 'restore', title: '오늘 주문을 다 잃을 뻔했다', ask: '낮에 주문 표를 비워 버렸어요. 잃는 것이 없게, 두 시간 안에 되돌릴 수 있는 준비를 해 두세요.', start: { event: 'delete', pitr: false, how: 'swap', replica: true }, lock: ['event', 'gb', 'noticed'], goal: r => r.lost === 0 && r.down <= 120, hint: '복사본은 도움이 안 돼요. 어느 시각으로 되살릴 수 있는지, 사고 뒤의 주문은 어떻게 되는지, 얼마나 헤매는지 세 가지를 보세요.', why: '새벽 백업 + 바뀐 기록으로 사고 바로 앞까지 되살리고, 지워진 줄만 옮겨요. 미리 해 봤다면 한 시간을 아껴요.' },
  { id: 'thief', kind: 'restore', title: '백업까지 지워졌다', ask: '계정을 빼앗은 사람이 DB와 백업을 모두 지웠어요. 그래도 새벽의 모습으로는 되살릴 수 있게, 두 시간 안에 되도록 준비해 두세요.', start: { event: 'thief', replica: true }, lock: ['event', 'gb'], goal: r => !r.gone && r.down <= 120, hint: '같은 계정 안에 둔 것은 모두 지울 수 있어요.', why: '백업 하나는 다른 계정에, 정한 날까지 아무도 지울 수 없게 잠가 둬요. 돈을 요구하는 해커는 백업부터 지워요.' },
  ...[['plan1', '한 줄 고쳤을 뿐인데', 'db_name', ['db_gb', 'schedule', 'logs']], ['plan2', '암호화를 켜 달라는 요청', 'db_encrypt', ['db_class', 'versioning', 'schedule']], ['plan3', '이름을 새로 짓자', 'name', ['db_multi', 'db_gb', 'logs']]].map(([id, title, pick, rest]) => ({ id, kind: 'plan', title, ask: '네 가지를 바꾸자고 해요. 이 가운데 그대로 적용하면 데이터를 잃는 것은 무엇일까요?', pick, options: [pick, ...rest].sort((a, b) => a.charCodeAt(1) * 7 % 5 - b.charCodeAt(1) * 7 % 5 || a.localeCompare(b)), why: CHANGES.find(c => c.id === pick).why })),
];
export const runCloud = (cfg, use) => ({ cfg: { ...CLOUD, ...cfg }, ...costOf(cfg, use) });
export { reviewRestore, runDeploy, runRestore };
