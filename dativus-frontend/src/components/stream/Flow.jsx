import { useEffect, useMemo, useState } from 'react';
import { INCIDENTS } from '../../utils/stream';
import { tellStream } from '../../utils/streamReview';

const total = (s) => s.lag.reduce((a, b) => a + b, 0);
/** 파티션과 컨슈머의 그 순간 */
function Picture({ r, now }) {
  const n = now.lag.length, m = r.cfg.consumers, row = 34, h = Math.max(n, m) * row + 34, top = Math.max(20, ...r.seconds.flatMap(s => s.lag)), py = (i) => 30 + (h - 34 - n * row) / 2 + i * row, cy = (i) => 30 + (h - 34 - m * row) / 2 + i * row, down = new Set(now.down), word = (i) => (down.has(i) ? '멈춤' : now.wait ? '기다림' : now.share[i].length ? '일하는 중' : '노는 중');
  return (
    <svg className="st-pic" viewBox={`0 0 760 ${h}`} role="img" aria-label={`${now.t}초. 파티션마다 밀린 수: ${now.lag.join(', ')}. ${down.size ? `멈춘 컨슈머 ${down.size}개${now.wait ? ', 나머지도 기다리는 중' : ''}` : '컨슈머는 모두 돌고 있음'}`}>
      <text x="150" y="14">파티션에 밀린 주문</text><text x="545" y="14">컨슈머</text>
      <rect x="4" y={h / 2 - 22} width="78" height="44" rx="8" className="st-box" /><text x="43" y={h / 2 + 5} textAnchor="middle">주문</text>
      {now.lag.map((_, p) => <g key={p}><path d={`M82 ${h / 2}C115 ${h / 2} 110 ${py(p) + 12} 146 ${py(p) + 12}`} className="st-line" /><rect x="150" y={py(p)} width="250" height="24" rx="5" className="st-lane" /><rect x="150" y={py(p)} width={Math.min(250, (250 * now.lag[p]) / top)} height="24" rx="5" className={now.lag[p] > 100 ? 'st-lag many' : 'st-lag'} /><text x="408" y={py(p) + 17}>{now.lag[p]}건</text></g>)}
      {now.share.map((parts, i) => parts.map(p => <path key={p} d={`M455 ${py(p) + 12}C500 ${py(p) + 12} 495 ${cy(i) + 12} 540 ${cy(i) + 12}`} className={down.has(i) ? 'st-line cut' : 'st-line'} />))}
      {now.share.map((parts, i) => <g key={i}><rect x="545" y={cy(i)} width="118" height="24" rx="5" className={down.has(i) ? 'st-man down' : now.wait ? 'st-man wait' : parts.length ? 'st-man' : 'st-man idle'} /><text x="604" y={cy(i) + 17} textAnchor="middle" className="st-in">{i + 1}번 {word(i)}</text>{parts.length > 0 && !down.has(i) && <path d={`M663 ${cy(i) + 12}C685 ${cy(i) + 12} 680 ${h / 2} 700 ${h / 2}`} className="st-line" />}</g>)}
      <rect x="700" y={h / 2 - 22} width="56" height="44" rx="8" className="st-box" /><text x="728" y={h / 2 + 5} textAnchor="middle">표</text>
    </svg>
  );
}
/** 밀린 양의 흐름 */
function Lag({ r, at, onAt }) {
  const W = 760, H = 120, L = 46, B = 20, last = r.seconds.at(-1).t, hi = Math.max(10, r.peak), x = (t) => L + ((W - L - 10) * t) / last, y = (v) => 8 + ((H - B - 8) * (hi - v)) / hi;
  return (
    <svg className="st-pic st-lagline" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`밀린 양의 흐름. 가장 많을 때 ${r.peak}건`} onPointerMove={e => { if (e.buttons) onAt(e); }} onPointerDown={onAt}>
      {[0, hi].map(v => <g key={v}><line x1={L} x2={W - 10} y1={y(v)} y2={y(v)} className="st-grid" /><text x={L - 6} y={y(v) + 4} textAnchor="end">{v.toLocaleString()}</text></g>)}
      {[0, 40, 80, 120].filter(t => t <= last).map(t => <text key={t} x={x(t)} y={H - 4} textAnchor="middle">{t}초</text>)}
      {r.cfg.incident && <line x1={x(40)} x2={x(40)} y1="8" y2={H - B} className="st-event" />}
      <polyline points={r.seconds.map(s => `${x(s.t)},${y(total(s))}`).join(' ')} className="st-path" />
      <line x1={x(at)} x2={x(at)} y1="8" y2={H - B} className="st-now" />
    </svg>
  );
}
export default function Flow({ r }) {
  const last = r.seconds.length - 1, [i, setI] = useState(Math.min(60, last)), [play, setPlay] = useState(false), at = Math.min(i, last), now = r.seconds[at], said = useMemo(() => tellStream(r), [r]);
  useEffect(() => { if (!play) return undefined; const k = setInterval(() => setI(v => Math.min(v + 1, last)), 120); return () => clearInterval(k); }, [play, last]);
  const running = play && at < last, drag = (e) => { const b = e.currentTarget.getBoundingClientRect(), f = ((e.clientX - b.left) / b.width) * 760; setPlay(false); setI(Math.max(0, Math.min(last, Math.round(((f - 46) / 704) * r.seconds.at(-1).t)))); };
  return (
    <>
      <div className="st-sums"><div><span>진짜 매출</span><b>{r.truth.toLocaleString()}원</b></div><div className={r.sum === r.truth ? 'ok' : 'bad'}><span>표에 쌓인 매출</span><b>{r.sum.toLocaleString()}원</b></div><div className={r.sum === r.truth ? 'ok' : 'bad'}><span>차이</span><b>{r.sum === r.truth ? '없음' : `${r.sum > r.truth ? '+' : '−'}${Math.abs(r.sum - r.truth).toLocaleString()}원`}</b></div></div>
      <ul className="st-said">{said.map(s => <li key={s.text} className={s.bad ? 'bad' : ''}><i aria-hidden="true">{s.bad ? '!' : '✓'}</i>{s.text}</li>)}</ul>
      <div className="st-play"><button onClick={() => { if (running) setPlay(false); else { if (at >= last) setI(0); setPlay(true); } }}>{running ? '멈추기' : '흘려 보기'}</button><input type="range" min="0" max={last} value={at} aria-label="시각" onChange={e => { setPlay(false); setI(Number(e.target.value)); }} /><span>{now.t}초{r.cfg.incident && now.t >= 40 && now.t < 44 ? `: ${INCIDENTS[r.cfg.incident]}` : ''}</span></div>
      <div className="st-scroll" tabIndex={0} role="region" aria-label="흐름 그림"><Picture r={r} now={now} /></div>
      <h3>밀린 양</h3><Lag r={r} at={now.t} onAt={drag} />
      <details><summary>시간대별 매출 견주기</summary><div className="gym-table"><table><thead><tr><th>시간</th><th>진짜</th><th>쌓인 것</th><th>차이</th></tr></thead><tbody>{r.windows.map(w => <tr key={w.from} className={w.got === w.right ? '' : 'st-off'}><td>{w.from}~{w.from + 10}초</td><td className="num">{w.right.toLocaleString()}</td><td className="num">{w.got.toLocaleString()}</td><td className="num">{w.got === w.right ? '' : (w.got - w.right).toLocaleString()}</td></tr>)}</tbody></table></div></details>
    </>
  );
}
