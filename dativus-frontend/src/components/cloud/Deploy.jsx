import { useState } from 'react';
import { BADS, DBS, HOWS } from '../../utils/deploySim';

const list = (o) => Object.entries(o), ROWS = [['내보내는 것', [['bad', '새 판은', list(BADS)], ['db', 'DB도 바꾸나', list(DBS)]]], ['내보내는 방법', [['how', '방법', list(HOWS)], ['share', '먼저 보내는 만큼', [5, 10, 25, 50].map(n => [n, `${n}%`])], ['bake', '지켜보는 시간', [5, 10, 15, 20].map(n => [n, `${n}분`])], ['ready', '준비됐는지 확인하고 보내기'], ['watch', '오류가 늘면', [['alarm', '2분 만에 저절로 되돌린다'], ['none', '문의가 오면 안다 (15분)']]]]]];
export function DeploySettings({ cfg, lock = [], onChange }) {
  const off = (k) => lock.includes(k) || (['share', 'bake'].includes(k) && cfg.how !== 'canary');
  return ROWS.map(([name, rows]) => <section key={name}><h2>{name}</h2>{rows.map(([k, text, l]) => (l
    ? <label key={k} className="st-set">{text} <select value={cfg[k]} disabled={off(k)} onChange={e => onChange({ [k]: typeof cfg[k] === 'number' ? Number(e.target.value) : e.target.value })}>{l.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
    : <label key={k} className="st-check"><input type="checkbox" checked={cfg[k]} disabled={off(k)} onChange={e => onChange({ [k]: e.target.checked })} /> {text}</label>))}</section>);
}
const clock = (s) => `${Math.floor(s / 60)}분${s % 60 ? ` ${s % 60}초` : ''}`, ENDS = { done: '모두 새 판', back: '옛 판으로 되돌림', stuck: '바꾸다 멈춤 (옛 판이 계속 일함)', mixed: '섞여 있음' };
function Flow({ r }) {
  const [at, setAt] = useState(null), W = 760, H = 170, L = 44, B = 22, last = r.seconds.length, hi = Math.max(0.1, r.peak), x = (t) => L + ((W - L - 8) * t) / last, y = (v) => 8 + ((H - B - 8) * (hi - v)) / hi, area = (f, h) => `M${x(0)} ${h(0)}${r.seconds.filter((_, i) => i % 5 === 0).map(s => `L${x(s.t).toFixed(1)} ${h(f(s)).toFixed(1)}`).join('')}L${x(last)} ${h(0)}Z`, now = at === null ? null : r.seconds[at];
  return (
    <figure className="bo-fig">
      <svg viewBox={`0 0 ${W} ${H + 34}`} role="img" aria-label={`40분 동안의 오류 비율. 가장 높을 때 ${Math.round(r.peak * 100)}%`} onPointerLeave={() => setAt(null)} onPointerMove={e => { const b = e.currentTarget.getBoundingClientRect(); setAt(Math.max(0, Math.min(last - 1, Math.round((((e.clientX - b.left) / b.width) * W - L) / ((W - L - 8) / last))))); }}>
        {[0, hi].map(v => <g key={v}><line x1={L} x2={W - 8} y1={y(v)} y2={y(v)} className="bo-grid" /><text x={L - 6} y={y(v) + 4} textAnchor="end">{Math.round(v * 100)}%</text></g>)}
        <path d={area(s => s.err, y)} className="cl-err" />
        {[0, 10, 20, 30, 40].map(m => <text key={m} x={x(m * 60)} y={H - 6} textAnchor={m === 40 ? 'end' : 'middle'}>{m}분</text>)}
        <rect x={L} y={H + 6} width={W - L - 8} height="14" className="cl-old" />{r.seconds.filter((_, i) => i % 10 === 0).map(s => (s.fresh > 0 ? <rect key={s.t} x={x(s.t)} y={H + 6 + 14 * (1 - s.fresh)} width={(10 * (W - L - 8)) / last + 0.4} height={14 * s.fresh} className="cl-new" /> : null))}
        <text x={L - 6} y={H + 17} textAnchor="end">새 판</text>
        {now && <line x1={x(at)} x2={x(at)} y1="8" y2={H + 20} className="bo-cross" />}
      </svg>
      <figcaption>{now ? `${clock(now.t)}: 오류 ${(now.err * 100).toFixed(1)}%, 새 판이 받는 요청 ${Math.round(now.fresh * 100)}%` : '위는 오류 비율, 아래 띠는 새 판이 요청을 받는 만큼이에요.'}</figcaption>
    </figure>
  );
}
export function DeployView({ r }) {
  return (
    <>
      <p>서버 {r.cfg.servers}대가 초당 {r.cfg.rate}건을 받는 서비스예요. 1분에 새 판을 내보내기 시작해서 40분 동안 지켜봐요.</p>
      <div className="st-sums"><div className={r.failed ? 'bad' : 'ok'}><span>오류를 겪은 요청</span><b>{r.failed.toLocaleString()}건</b></div><div className={r.down ? 'bad' : ''}><span>거의 멈춘 시간</span><b>{r.down ? clock(r.down) : '없음'}</b></div><div className={r.still ? 'bad' : ''}><span>끝난 모습</span><b className="cl-end">{ENDS[r.end]}{r.still ? ', 아직 오류' : ''}</b></div><div><span>더 쓴 서버</span><b>{r.extra ? `${r.extra}대·분` : '없음'}</b></div></div>
      <Flow r={r} />
      <ol className="cl-events">{r.events.map((e, i) => <li key={i}><b>{clock(e.t)}</b> {e.text}</li>)}</ol>
    </>
  );
}
