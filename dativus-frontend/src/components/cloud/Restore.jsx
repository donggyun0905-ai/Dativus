import { EVENTS } from '../../utils/drills';

const span = (m) => (m === Infinity ? '되돌릴 수 없음' : m === 0 ? '없음' : m < 60 ? `${m}분` : `${Math.floor(m / 60)}시간${m % 60 ? ` ${m % 60}분` : ''}`);
export function RestoreSettings({ cfg, lock = [], onChange }) {
  const pick = (k, text, l, off) => <label className="st-set">{text} <select value={cfg[k]} disabled={lock.includes(k) || off} onChange={e => onChange({ [k]: typeof cfg[k] === 'number' ? Number(e.target.value) : e.target.value })}>{l.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>, tick = (k, text) => <label className="st-check"><input type="checkbox" checked={cfg[k]} disabled={lock.includes(k)} onChange={e => onChange({ [k]: e.target.checked })} /> {text}</label>;
  return (
    <>
      <section><h2>낮 2시 20분의 사고</h2>{pick('event', '무슨 일', Object.entries(EVENTS))}{pick('noticed', '알아채기까지', [[5, '5분'], [40, '40분'], [180, '3시간']], cfg.event !== 'delete')}{pick('gb', 'DB 크기', [[10, '10GB'], [50, '50GB'], [500, '500GB']])}</section>
      <section><h2>미리 해 둔 것</h2>{pick('snap', '새벽 백업', [['daily', '날마다 4시'], ['none', '없음']])}{tick('pitr', '바뀐 기록도 모으기 (원하는 시각으로)')}{tick('replica', '다른 곳에 복사본 두기 (Multi-AZ)')}{tick('vault', '다른 계정에 잠근 사본')}{tick('tried', '석 달마다 되살려 보기')}</section>
      <section><h2>되살린 뒤</h2>{pick('how', '되돌리는 법', [['copy', '지워진 것만 옮기기'], ['swap', '통째로 바꿔 끼우기']], cfg.event !== 'delete')}</section>
    </>
  );
}
export function RestoreView({ r }) {
  return (
    <>
      <p>낮 2시 20분에 사고가 났어요. 미리 해 둔 것에 따라 무엇을 잃고 얼마나 멈추는지 봐요.</p>
      <div className="st-sums"><div className={r.lost ? 'bad' : 'ok'}><span>잃은 데이터</span><b>{r.gone ? '모두' : r.lost ? `${span(r.lost)}치` : '없음'}</b></div><div className={r.down > 120 ? 'bad' : ''}><span>되돌리기까지</span><b>{span(r.down)}</b></div></div>
      <ol className="cl-events">{r.steps.map((s, i) => <li key={i}><b>{s.at}</b> {s.text}</li>)}</ol>
    </>
  );
}
