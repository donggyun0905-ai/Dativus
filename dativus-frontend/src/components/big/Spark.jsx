import { useState } from 'react';
import { SHUFFLES } from '../../utils/bigReview';

const SETS = [
  ['하는 일', [['what', '주문을', [['join', '회원 표와 잇기'], ['sum', '회원마다 더하기'], ['list', '회원마다 늘어놓기']]]]],
  ['다루는 것', [['files', '원본 파일 수', [[100, '100개 (115MB씩)'], [1000, '1,000개'], [50000, '5만 개 (0.2MB씩)']]], ['small', '회원 표 크기', [[5, '5MB'], [60, '60MB'], [500, '500MB'], [2000, '2GB']]], ['hot', '비회원 주문이', [[0, '없음'], [0.1, '전체의 10%'], [0.3, '전체의 30%']]]]],
  ['일꾼', [['cores', '코어', [[8, '8개'], [16, '16개'], [32, '32개'], [64, '64개']]], ['mem', '코어마다 메모리', [[2, '2GB'], [4, '4GB'], [8, '8GB']]]]],
  ['하는 방법', [['join', '두 표를 잇는 법', [['auto', 'Spark가 고르게'], ['shuffle', '같은 키끼리 모으기'], ['broadcast', '작은 표 퍼뜨리기']]], ['shuffle', '모은 뒤 조각 수', SHUFFLES.map(n => [n, `${n.toLocaleString()}개`])], ['aqe', '자동 조절 (AQE)'], ['salt', '키에 소금', [[1, '안 뿌림'], [8, '8조각으로'], [16, '16조각으로']]], ['write', '날짜별 폴더로 저장', [['asis', '그대로'], ['day', '날짜로 모은 뒤']]]]],
];
export function SparkSettings({ cfg, lock = [], onChange }) {
  const off = (k) => lock.includes(k) || (cfg.what !== 'join' && ['small', 'join', 'write'].includes(k));
  return SETS.map(([name, rows]) => <section key={name}><h2>{name}</h2>{rows.map(([k, text, list]) => (list
    ? <label key={k} className="st-set">{text} <select value={cfg[k]} disabled={off(k)} onChange={e => onChange({ [k]: typeof cfg[k] === 'number' ? Number(e.target.value) : e.target.value })}>{list.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
    : <label key={k} className="st-check"><input type="checkbox" checked={cfg[k]} disabled={off(k)} onChange={e => onChange({ [k]: e.target.checked })} /> {text}</label>))}</section>);
}
const sec = (s) => (s < 10 ? `${s.toFixed(1)}초` : s < 600 ? `${Math.round(s)}초` : `${(s / 60).toFixed(0)}분`), amount = (mb) => (mb >= 1000 ? `${(mb / 1024).toFixed(1)}GB` : `${mb < 10 ? mb.toFixed(1) : Math.round(mb)}MB`);
/** 코어마다 언제 무엇을 했나. 칸이 너무 많으면 이웃한 것을 합쳐 그린다 */
function Lanes({ r }) {
  const [at, setAt] = useState(null), shown = r.stages[0].lanes.length, W = 760, row = Math.max(5, Math.min(13, 230 / shown)), starts = r.stages.map((_, k) => r.stages.slice(0, k).reduce((a, s) => a + s.end, 0)), x = (t) => (W * t) / r.time, H = shown * row;
  return (
    <figure className="bd-lanes">
      <svg viewBox={`0 0 ${W} ${H + 20}`} role="img" aria-label={`코어 ${shown}개가 일한 모습. 모두 ${sec(r.time)}, 코어가 논 시간 ${Math.round(r.idle * 100)}%`} onMouseLeave={() => setAt(null)}>
        <rect width={W} height={H} className="bd-idle" />
        {r.stages.map((s, k) => s.lanes.map((l, c) => { const thick = []; for (const t of l) { const last = thick.at(-1); if (last && x(t.len) < 1.5 && x(last.len) < 6) last.len = t.at + t.len - last.at; else thick.push({ ...t }); } return thick.map(t => <rect key={`${k}-${c}-${t.i}`} x={x(starts[k] + t.at)} y={c * row + 0.5} width={Math.max(0.6, x(t.len) - 0.6)} height={row - 1} className={`bd-s${k}${s.tasks[t.i] > s.mid * 3 ? ' big' : ''}`} onMouseEnter={() => setAt(`${s.name} ${t.i + 1}번 조각: ${sec(s.tasks[t.i])}, ${amount(s.mb[t.i])}`)} />); }))}
        {starts.map((t, k) => <g key={k}>{k > 0 && <line x1={x(t)} x2={x(t)} y1="0" y2={H} className="bd-cut" />}<text x={Math.min(x(t) + 3, W - 90)} y={H + 15}>{sec(t)}</text></g>)}
      </svg>
      <figcaption>{at || '가로는 시간, 한 줄이 코어 하나예요. 빈 곳은 할 일이 없어 기다린 시간이에요.'}</figcaption>
    </figure>
  );
}
export function SparkView({ r }) {
  return (
    <>
      <p>{r.job.what === 'join' ? '주문 1억 줄(11GB)을 회원 표와 이어 날짜 90일의 폴더로 저장하는 일이에요.' : r.job.what === 'sum' ? '주문 1억 줄(11GB)을 회원마다 더하는 일이에요. 읽는 쪽에서 먼저 더해 줄인 뒤에 보내요.' : '주문 1억 줄(11GB)을 회원마다 모아 시간 순서로 늘어놓는 일이에요. 미리 줄일 방법이 없어요.'} 시간은 견주기 위한 어림이에요.</p>
      {r.failed ? <div className="gym-verdict no" role="alert"><b>메모리 부족으로 죽었어요</b><p>{r.failed}</p></div> : <>
        <div className="st-sums"><div><span>걸린 시간</span><b>{sec(r.time)}</b></div><div className={r.idle > 0.3 ? 'bad' : ''}><span>코어가 논 시간</span><b>{Math.round(r.idle * 100)}%</b></div><div><span>주고받은 양</span><b>{amount(r.shuffled + r.sent)}</b></div><div className={r.files > 1000 ? 'bad' : 'ok'}><span>저장된 파일</span><b>{r.files.toLocaleString()}개</b></div><div className={r.spill ? 'bad' : ''}><span>디스크로 넘친 양</span><b>{r.spill ? amount(r.spill) : '없음'}</b></div></div>
        <Lanes r={r} />
        <div className="gym-table"><table><thead><tr><th>단계</th><th>조각</th><th>가운데 조각</th><th>가장 오래 걸린 조각</th><th>단계 시간</th></tr></thead><tbody>{r.stages.map((s, k) => <tr key={s.id} className={s.most > s.mid * 3 ? 'st-off' : ''}><td><i className={`bd-key bd-s${k}`} />{s.name}</td><td className="num">{s.tasks.length.toLocaleString()}</td><td className="num">{sec(s.mid)}</td><td className="num">{sec(s.most)}</td><td className="num">{sec(s.end)}</td></tr>)}</tbody></table></div>
        <p className="bd-note">{r.kind === 'group' ? `서로 주고받은 것은 ${amount(r.shuffled)}예요.` : r.kind === 'broadcast' ? `회원 표 ${r.job.small}MB를 모든 일꾼에게 나눠 줬어요. 잇는 동안 주문은 움직이지 않았어요.` : '주문과 회원을 같은 회원끼리 모으느라 서로 주고받았어요.'}{r.kind !== 'group' && r.job.write === 'day' && ' 저장하기 전에 날짜끼리 모으느라 주문을 한 번 더 주고받았어요.'} {r.notes.join(' ')} 저장된 파일 하나는 {r.size < 1 ? '1MB도 안 돼요' : `${r.size.toFixed(0)}MB쯤이에요`}.</p></>}
    </>
  );
}
