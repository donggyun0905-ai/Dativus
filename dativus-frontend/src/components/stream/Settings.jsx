import { INCIDENTS } from '../../utils/stream';

const NUM = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
/** 설정 칸: [이름, 말, 고를 것(값, 말)] 이나 [이름, 말] (켜고 끄기) */
const GROUPS = [
  ['보내는 쪽', [['from', '앱이 보내는 방법', [['direct', '저장하고 바로 보낸다'], ['outbox', '보낼 것도 함께 저장']]], ['rate', '1초에', [5, 20, 40].map(n => [n, `${n}건`])], ['key', '키', [['none', '없음'], ['order', '주문 번호'], ['shop', '가게 번호']]], ['acks', '언제 “받았다”로 치나', [['all', '모든 복사본이 받으면'], ['1', '한 대만 받으면']]], ['idempotent', '다시 보내도 한 번만 적기'], ['skew', '큰 가게 하나가 70%'], ['late', '늦게 보내는 전화기가 있음']]],
  ['받는 쪽', [['partitions', '파티션', NUM(1, 12).map(n => [n, `${n}개`])], ['consumers', '컨슈머', NUM(1, 12).map(n => [n, `${n}개`])], ['work', '하나 처리하는 데', [20, 60, 100, 120, 200].map(n => [n, `${n / 1000}초`])], ['commit', '“다 읽었다”를 적는 때', [['after', '처리한 뒤'], ['before', '처리하기 전'], ['auto', '5초마다 저절로']]], ['named', '컨슈머에 이름표 붙이기'], ['bad', '읽을 수 없으면', [['stop', '멈춘다'], ['skip', '버린다'], ['dlq', '따로 모은다']]]]],
  ['저장', [['sink', '쌓는 방법', [['append', '그냥 쌓는다'], ['upsert', '처리한 번호면 건너뛴다'], ['tx', '읽은 곳까지 함께 저장']]], ['guard', '상태는 더 새것일 때만 덮어쓰기'], ['time', '시간대를 나누는 기준', [['event', '일어난 때'], ['process', '받은 때']]], ['wait', '늦은 것을 기다리는 시간', [10, 30, 60, 90].map(n => [n, `${n}초`])]]],
];
export default function Settings({ cfg, lock = [], onChange }) {
  const off = (k) => lock.includes(k) || (k === 'commit' && cfg.sink === 'tx') || (k === 'wait' && cfg.time !== 'event') || (k === 'idempotent' && cfg.acks !== 'all');
  return (
    <>
      {!lock.includes('incident') && <section><h2>사고</h2><label className="st-set">40초에 <select value={cfg.incident} onChange={e => onChange({ incident: e.target.value })}><option value="">아무 일도 없다</option>{Object.entries(INCIDENTS).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label></section>}
      {GROUPS.map(([name, rows]) => <section key={name}><h2>{name}</h2>{rows.map(([k, text, list]) => (list
        ? <label key={k} className="st-set">{text} <select value={cfg[k]} disabled={off(k)} onChange={e => onChange({ [k]: typeof cfg[k] === 'number' ? Number(e.target.value) : e.target.value })}>{list.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
        : <label key={k} className="st-check"><input type="checkbox" checked={cfg[k]} disabled={off(k)} onChange={e => onChange({ [k]: e.target.checked })} /> {text}</label>))}</section>)}
    </>
  );
}
