// 배포 연습장의 사고 훈련: 되살리기 셈과, 무엇부터 할지 고르는 훈련 (순수 함수)
export const RESTORE = { event: 'delete', snap: 'daily', pitr: true, replica: false, vault: false, tried: false, how: 'copy', gb: 50, noticed: 40 };
export const EVENTS = { delete: '조건을 빠뜨린 DELETE', disk: 'DB 서버가 고장 남', zone: '데이터센터 한 곳이 멈춤', thief: '계정을 빼앗겨 백업까지 지워짐' };
const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(Math.round(m) % 60).padStart(2, '0')}`;
/** 사고는 14:20, 새벽 백업은 04:00. → {lost: 잃은 분, down: 못 쓴 분, gone, steps: [{at, text}]} 되살리는 속도는 어림 */
export function runRestore(input) {
  const c = { ...RESTORE, ...input }, hit = 14 * 60 + 20, night = 4 * 60, steps = [], say = (at, text) => steps.push({ at: hhmm(at % 1440) + (at >= 1440 ? ' (다음 날)' : ''), text }), delay = c.tried ? 5 : 60, copy = 15 + c.gb * 0.2;
  say(hit, `사고: ${EVENTS[c.event]}`);
  if (c.replica && (c.event === 'disk' || c.event === 'zone')) { say(hit + 2, '다른 곳의 복사본이 이어받음'); return { cfg: c, lost: 0, down: 2, gone: false, steps }; }
  if (c.replica && c.event === 'delete') say(hit, '복사본에도 똑같이 지워짐. 복사본은 백업이 아니에요');
  const seen = c.event === 'delete' ? hit + c.noticed : hit + 5; say(seen, c.event === 'delete' ? '숫자가 이상하다는 말을 듣고 알아챔' : '경보를 받음');
  if (c.event === 'thief' && !c.vault) { say(seen + 30, '백업도 모두 지워져 있음'); return { cfg: c, lost: Infinity, down: Infinity, gone: true, steps }; }
  const from = c.event === 'thief' ? 'vault' : c.pitr ? 'pitr' : c.snap === 'daily' ? 'snap' : ''; if (!from) { say(seen + 10, '되살릴 백업이 없음'); return { cfg: c, lost: Infinity, down: Infinity, gone: true, steps }; }
  say(seen + delay, c.tried ? '적어 둔 차례대로 되살리기 시작' : '한 시간 동안 어떻게 하는지 찾아봄. 해 본 사람이 없음'); const back = seen + delay + copy, kept = from === 'pitr' ? (c.event === 'delete' ? hit : hit - 5) : night;
  say(back, `${hhmm(kept)}의 모습으로 되살린 DB가 켜짐`); let lost = hit - kept, end = back;
  if (c.event === 'delete') { if (c.how === 'copy') { end = back + 20; say(end, '지워진 줄만 골라 원래 DB로 옮김. 사고 뒤에 들어온 것도 그대로'); } else { lost += back - hit; say(back, `통째로 바꿔 끼움. 사고 뒤 ${Math.round(back - hit)}분 동안 들어온 것은 사라짐`); } }
  if (lost) say(end, `${Math.round(lost)}분치를 잃음`); return { cfg: c, lost: Math.round(lost), down: Math.round(end - hit), gone: false, steps };
}
export function reviewRestore(input) {
  const c = { ...RESTORE, ...input }, out = [], say = (level, what, why, fix, doing) => out.push({ level, what, why, fix, doing });
  if (!c.pitr) say(c.snap === 'daily' ? '주의' : '위험', c.snap === 'daily' ? '새벽 백업만으로는 하루치를 잃을 수 있어요' : '백업이 없어요', '바뀐 기록(WAL)까지 모아 두면 사고 바로 앞 시각으로 되살릴 수 있어요. 관리형 DB는 백업을 켜기만 하면 돼요.', { pitr: true, snap: 'daily' }, '원하는 시각으로 되살리기 켜기');
  if (!c.tried) say('위험', '되살려 본 적이 없어요', '되살려 보지 않은 백업은 백업이 아니에요. 사고가 난 날 처음 해 보면 방법을 찾느라 한 시간이 가고, 백업이 비어 있던 것을 그때 알게 돼요.', { tried: true }, '석 달에 한 번 되살려 보기');
  if (!c.vault) say('주의', '백업이 같은 계정에만 있어요', '계정을 빼앗기면 백업부터 지워요. 다른 계정에, 지울 수 없게 잠근 사본을 하나 두세요.', { vault: true }, '다른 계정에 잠근 사본');
  if (c.how === 'swap') say('주의', '통째로 바꿔 끼우면 사고 뒤의 것을 잃어요', '사고 뒤에도 주문은 계속 들어와요. 되살린 DB를 옆에 켜고, 지워진 줄만 가져오세요.', { how: 'copy' }, '지워진 것만 옮기기');
  if (c.replica) say('제안', '복사본은 백업을 대신하지 못해요', '서버가 고장 났을 때는 바로 이어받지만, 잘못 지운 것은 복사본에도 똑같이 지워져요. 둘 다 있어야 해요.', null, '');
  const rank = { 위험: 0, 주의: 1, 제안: 2 }; return out.sort((a, b) => rank[a.level] - rank[b.level]);
}

/** 차례 고르기. steps는 옳은 차례. 각 단계의 wrong은 그때 고르기 쉬운 틀린 일 [말, 까닭, 허비한 분] */
export const DRILLS = [
  { id: 'leak', title: 'AWS 열쇠가 공개 저장소에 올라갔다', story: '토요일 밤, 동료가 올린 커밋에 AWS 열쇠가 들어 있다는 메일이 왔어요. 올라간 지 20분 됐어요.', steps: [
    { do: '그 열쇠를 바로 끈다 (비활성화)', why: '로봇이 공개 저장소를 계속 훑어서 몇 분이면 쓰기 시작해요. 무엇을 하든 이것이 먼저예요. 지우지 않고 끄면, 무엇이 멈추는지 보고 되돌릴 수도 있어요.', wrong: [['저장소에서 그 커밋을 지운다', '이미 누군가 가져갔을 수 있고, 기록과 복사본에도 남아 있어요. 열쇠가 살아 있는 한 소용없어요.', 30], ['동료에게 전화해 무슨 열쇠인지 묻는다', '묻는 동안에도 열쇠는 살아 있어요. 끄고 나서 물어도 돼요.', 15]] },
    { do: '그 열쇠로 무엇을 했는지 기록(CloudTrail)을 본다', why: '모르는 곳에서 서버를 켰거나, 새 사용자와 새 열쇠를 만들어 뒀을 수 있어요. 안 보고 넘어가면 뒷문이 남아요.', wrong: [['새 열쇠를 만들어 서비스를 되살린다', '침입자가 만들어 둔 다른 문이 있으면 새 열쇠도 소용없어요. 먼저 봐야 해요.', 20], ['청구서를 확인한다', '청구서는 몇 시간 늦게 나와요. 지금 무슨 일이 있는지는 기록에 있어요.', 10]] },
    { do: '모르는 사용자·열쇠·서버를 없애고, 이미 나간 임시 출입증도 끊는다', why: '열쇠를 꺼도 그것으로 받아 둔 임시 출입증은 몇 시간 더 살아 있어요.', wrong: [['비밀번호를 모두 바꾼다', '도움은 되지만, 살아 있는 출입증과 켜진 서버는 그대로예요.', 20], ['계정을 통째로 닫는다', '서비스까지 멈추고, 무슨 일이 있었는지 볼 수도 없게 돼요.', 60]] },
    { do: '열쇠 없이 도는 방법(역할, OIDC)으로 바꿔 서비스를 되살린다', why: '새 열쇠로 갈아 끼우면 같은 일이 또 나요. 저장해 둔 열쇠가 없으면 새어 나갈 것도 없어요.', wrong: [['새 열쇠를 만들어 저장소의 비밀 칸에 넣는다', '전보다는 낫지만, 오래 사는 열쇠가 여전히 남아요.', 5]] },
    { do: '올리기 전에 열쇠를 찾아 막는 검사를 켜고, 있었던 일을 적어 나눈다', why: '사람은 또 실수해요. 막는 장치를 두고, 누구 탓이 아니라 무엇을 바꿀지를 적어요.', wrong: [['동료에게 주의를 준다', '주의만으로는 다음에 다른 사람이 똑같이 해요.', 5]] }] },
  { id: 'delete', title: '주문 표가 비었다', story: '운영 DB에서 WHERE를 빠뜨린 DELETE를 돌렸어요. 주문 표가 비었고, 새 주문은 계속 들어오고 있어요.', steps: [
    { do: '새벽에 도는 작업과 잘못된 값을 퍼뜨리는 것을 멈춘다', why: '빈 표를 읽은 작업이 돌면 분석용 표와 보고서까지 비어요. 번지는 것부터 막아요.', wrong: [['바로 DB를 통째로 어제로 되돌린다', '지금 들어오는 주문까지 사라져요. 되살리는 것은 옆에서 따로 해요.', 60], ['지운 사람을 찾는다', '찾는 동안 번져요. 나중에 해도 돼요.', 10]] },
    { do: '사고가 난 정확한 시각을 기록에서 찾는다', why: '1분이라도 뒤로 잡으면 지워진 뒤의 모습이, 너무 앞으로 잡으면 멀쩡한 주문을 잃은 모습이 돼요.', wrong: [['새벽 백업으로 되살리기 시작한다', '오늘 들어온 주문을 모두 잃어요. 시각만 찾으면 사고 바로 앞까지 되살릴 수 있어요.', 30]] },
    { do: '사고 바로 앞 시각으로, 새 DB를 옆에 하나 되살린다', why: '원래 DB는 건드리지 않아요. 잘못되면 다시 할 수 있어요.', wrong: [['원래 DB 위에 덮어 되살린다', '실패하면 남는 것이 없고, 사고 뒤의 주문도 사라져요.', 90]] },
    { do: '되살린 DB의 줄 수와 합계가 맞는지 본다', why: '엉뚱한 시각이거나 덜 되살아난 것을 그대로 옮기면 사고가 두 번 나요.', wrong: [['바로 주소를 바꿔 끼운다', '확인하지 않은 데이터로 서비스가 돌아요.', 40]] },
    { do: '지워진 줄만 원래 DB로 옮기고, 멈춘 작업을 다시 돌린다', why: '사고 뒤에 들어온 주문은 그대로 두고 빈 곳만 채워요. 그다음 멈춘 작업을 그날치부터 다시 돌려요.', wrong: [['되살린 DB로 통째로 바꾼다', '사고 뒤에 들어온 주문을 잃어요.', 30]] }] },
  { id: 'bill', title: '하루 만에 비용이 스무 배', story: '비용 알림이 왔어요. 어제 하루에 평소 한 달치가 나갔어요.', steps: [
    { do: '무엇이 늘었는지 비용을 종류와 이름표로 나눠 본다', why: '서버인지, 내보낸 데이터인지, 물어본 양인지에 따라 할 일이 전혀 달라요.', wrong: [['가장 큰 서버부터 끈다', '짐작으로 끄면 서비스만 멈추고 비용은 계속 나갈 수 있어요.', 30], ['AWS에 환불을 요청한다', '무엇 때문인지 모르면 요청할 수도 없고, 지금도 나가고 있어요.', 60]] },
    { do: '늘고 있는 그것을 멈춘다 (끝없이 도는 작업, 새는 열쇠)', why: '되풀이되는 질문이나 스스로를 다시 부르는 작업이 흔해요. 까닭을 다 알기 전이라도 멈출 수 있으면 멈춰요.', wrong: [['예산 한도를 올린다', '알림만 늦게 올 뿐, 비용은 그대로 나가요.', 20]] },
    { do: '왜 그랬는지 기록에서 찾아 고친다', why: '멈추기만 하면 다시 켤 때 또 나요.', wrong: [['다시 켜고 지켜본다', '같은 일이 또 일어나요.', 60]] },
    { do: '하루 단위 알림과 작업마다의 한도를 건다', why: '한 달 알림은 이미 늦어요. 하루 알림, 작업의 최대 시간, 한 번에 읽을 수 있는 양을 정해 둬요.', wrong: [['매일 아침 청구서를 보기로 한다', '사람은 며칠 지나면 안 봐요.', 5]] }] },
];
/** 그 단계에서 보일 것들: 옳은 것 하나와 틀린 것들을 늘 같은 순서로 섞는다 */
export const optionsOf = (d, i) => { const s = d.steps[i], l = [{ text: s.do, ok: true, why: s.why }, ...s.wrong.map(([text, why, cost]) => ({ text, ok: false, why, cost }))]; let k = [...d.id].reduce((a, c) => a * 31 + c.charCodeAt(0), i * 97 + 5); for (let a = l.length - 1; a > 0; a--) { k = (k * 1103515245 + 12345) % 2147483648; const b = Math.floor(k / 65536) % (a + 1); [l[a], l[b]] = [l[b], l[a]]; } return l; };
