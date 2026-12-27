import { useState } from 'react';

const COLORS = ['#257de0', '#f47230', '#00b894'], REST = '#475569', num = (v, d = 1) => (v === null ? '없음' : Number(v).toLocaleString(undefined, { maximumFractionDigits: d })), brief = (v) => (Math.abs(v) >= 1e8 ? `${num(v / 1e8)}억` : Math.abs(v) >= 1e4 ? `${num(v / 1e4)}만` : num(v)), md = (d) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
/** 눈금: 0을 넣고 보기 좋은 수로 */
function ticks(lo, hi) { const span = hi - lo || 1, p = 10 ** Math.floor(Math.log10(span / 3)), step = [1, 2, 5, 10].map(x => x * p).find(x => span / x <= 4) || 10 * p, out = []; for (let v = Math.floor(lo / step) * step; v <= hi + step * 0.999; v += step) out.push(Math.round(v / step) * step); return out; }

function Lines({ rows, zero, join, wide, goal }) {
  const [at, setAt] = useState(null), days = join ? [...new Set(rows.map(r => r[0]))].sort() : [...new Set(rows.map(r => r[0]))], names = [...new Set(rows.map(r => r[1]))], many = names.length > 1, W = wide ? 1120 : 560, H = wide ? 260 : 210, L = 52, B = 22, T = 10, Rt = many ? 92 : 58;
  const val = new Map(rows.map(r => [`${r[0]}|${r[1]}`, r[2] === null ? null : Number(r[2])])), all = [...[...val.values()].filter(v => v !== null), ...(goal === null || goal === undefined ? [] : [goal])], hi = Math.max(...all, 0), lo = zero === false ? Math.min(...all) : Math.min(0, ...all), t = ticks(lo, hi), top = t.at(-1), low = t[0], x = (i) => L + (i * (W - L - Rt)) / Math.max(days.length - 1, 1), y = (v) => T + ((top - v) * (H - T - B)) / ((top - low) || 1), color = (n, i) => (n === '그 밖' ? REST : COLORS[i % 3]);
  const ends = names.map((n, i) => { const last = [...days].reverse().find(d => val.get(`${d}|${n}`) !== null && val.get(`${d}|${n}`) !== undefined); return last && { n, i, y: y(val.get(`${last}|${n}`)), v: val.get(`${last}|${n}`), x: x(days.indexOf(last)) }; }).filter(Boolean).sort((a, b) => a.y - b.y); ends.forEach((e, k) => { if (k && e.y - ends[k - 1].y < 14) e.y = ends[k - 1].y + 14; }); for (let k = ends.length - 1, most = H - B - 2; k >= 0; k--) { ends[k].y = Math.min(ends[k].y, most); most = ends[k].y - 14; }
  const path = (n) => { let out = '', pen = false; days.forEach((d, i) => { const v = val.get(`${d}|${n}`); if (v === null || v === undefined) { pen = false; return; } out += `${pen ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`; pen = true; }); return out; }, every = Math.ceil(days.length / 6);
  const move = (e) => { const b = e.currentTarget.getBoundingClientRect(), i = Math.round((((e.clientX - b.left) / b.width) * W - L) / ((W - L - Rt) / Math.max(days.length - 1, 1))); setAt(Math.max(0, Math.min(days.length - 1, i))); };
  return (
    <figure className="bo-fig">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${names.filter(Boolean).join(', ')} ${days.length}칸의 흐름. 가장 큰 값 ${num(hi)}`} onPointerMove={move} onPointerLeave={() => setAt(null)}>
        {t.map(v => <g key={v}><line x1={L} x2={W - Rt} y1={y(v)} y2={y(v)} className="bo-grid" /><text x={L - 7} y={y(v) + 4} textAnchor="end">{brief(v)}</text></g>)}
        {days.map((d, i) => (i % every === 0 && (i + every * 0.6 < days.length || i === days.length - 1) ? <text key={d} x={x(i)} y={H - 5} textAnchor="middle">{md(d)}</text> : null))}
        {goal !== null && goal !== undefined && <g><line x1={L} x2={W - Rt} y1={y(goal)} y2={y(goal)} className="bo-goal" /><text x={L + 6} y={y(goal) - 5}>목표 {brief(goal)}</text></g>}
        {at !== null && <line x1={x(at)} x2={x(at)} y1={T} y2={H - B} className="bo-cross" />}
        {names.map((n, i) => <path key={n} d={path(n)} fill="none" stroke={color(n, i)} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" strokeDasharray={n === '그 밖' ? '5 4' : undefined} />)}
        {at !== null && names.map((n, i) => { const v = val.get(`${days[at]}|${n}`); return v === null || v === undefined ? null : <circle key={n} cx={x(at)} cy={y(v)} r="4.5" fill={color(n, i)} stroke="#fff" strokeWidth="2" />; })}
        {ends.map(e => <g key={e.n}>{at === null && <circle cx={e.x} cy={y(e.v)} r="4" fill={color(e.n, e.i)} stroke="#fff" strokeWidth="2" />}<text x={e.x + 9} y={e.y + 4} className="bo-end">{many ? e.n.slice(0, 8) : brief(e.v)}</text></g>)}
      </svg>
      <figcaption>{at === null ? (many ? names.map((n, i) => <span key={n}><i style={{ background: color(n, i) }} />{n}</span>) : ' ') : <><b>{days[at]}</b>{names.map((n, i) => <span key={n}>{many && <i style={{ background: color(n, i) }} />}{n} {num(val.get(`${days[at]}|${n}`) ?? null)}</span>)}</>}</figcaption>
    </figure>
  );
}
function Bars({ rows, zero, floor }) {
  const vals = rows.map(r => Number(r[1] ?? 0)), hi = Math.max(...vals, 0), lo = Math.min(...vals, 0), cut = zero === false ? floor ?? Math.min(...vals) * 0.95 : lo, w = (v) => Math.max(0.6, (100 * (v - cut)) / ((hi - cut) || 1));
  return <div className="bo-bars" role="table" aria-label="막대">{rows.map((r, i) => <div key={r[0]} role="row" title={`${r[0]}: ${num(r[1])} (${num(r[2])}건)`}><span role="cell">{r[0]}</span><div role="cell"><i className={r[0] === '그 밖' ? 'rest' : ''} style={{ width: `${w(vals[i])}%` }} /></div><b role="cell">{r[1] === null ? '없음' : brief(Number(r[1]))}</b></div>)}{zero === false && floor === undefined && <p>막대가 {num(cut, 0)}에서 시작해요</p>}</div>;
}
/** 처음 온 때마다, 몇 달 뒤에 몇 %가 다시 왔나 */
function Cohort({ rows }) {
  const firsts = [...new Set(rows.map(r => r[0]))], most = Math.max(...rows.map(r => Number(r[1]))), at = new Map(rows.map(r => [`${r[0]}|${r[1]}`, Number(r[2])])), size = new Map(rows.map(r => [r[0], Number(r[3])]));
  return <div className="gym-table bo-cohort"><table><thead><tr><th>처음 온 때</th><th>사람</th>{Array.from({ length: most }, (_, i) => <th key={i}>{i + 1}번째 뒤</th>)}</tr></thead><tbody>{firsts.map((f, k) => <tr key={f}><th>{f}</th><td className="num">{num(size.get(f))}</td>{Array.from({ length: most }, (_, i) => { const v = at.get(`${f}|${i + 1}`), over = i + 1 > firsts.length - 1 - k; return <td key={i} className="num" style={over && v === undefined ? undefined : { background: `color-mix(in srgb, #257de0 ${Math.round((v || 0) * 0.55)}%, #fff)` }}>{v === undefined ? (over ? '' : '0%') : `${num(v, 0)}%`}</td>; })}</tr>)}</tbody></table></div>;
}
function Funnel({ rows }) {
  const top = Number(rows[0]?.[2]) || 1;
  return <div className="bo-funnel">{rows.map((r, i) => { const v = Number(r[2]), before = i ? Number(rows[i - 1][2]) : 0; return <div key={r[0]}><span>{r[1]}</span><div><i style={{ width: `${Math.max(0.6, (100 * v) / top)}%` }} /></div><b>{num(v)}명</b>{i > 0 && <small>앞 단계의 {before ? num((100 * v) / before, 0) : 0}%{i > 1 ? `, 처음의 ${num((100 * v) / top, 0)}%` : ''}</small>}</div>; })}</div>;
}
export default function Chart({ kind, rows, zero, floor, join, wide, days, goal, under, unit }) {
  if (kind === 'number') {
    const [now, before, n] = rows[0].map(v => (v === null ? null : Number(v))), diff = now !== null && before ? (100 * (now - before)) / Math.abs(before) : null;
    return <div className="bo-num"><b>{now === null ? '없음' : `${num(now)}${unit === '%' ? '%' : ''}`}</b><span>{diff === null ? `앞 ${days}일에는 견줄 것이 없어요` : <>앞 {days}일보다 <strong>{Math.abs(diff) < 0.05 ? '그대로' : `${diff > 0 ? '▲' : '▼'} ${num(Math.abs(diff))}%`}</strong> <small>({num(before)})</small></>}</span>{goal !== null && goal !== undefined && now !== null && <span className={(under === false ? now > goal : now < goal) ? 'miss' : ''}>{under === false ? '한도' : '목표'} {num(goal)}{(under === false ? now > goal : now < goal) ? `보다 ${num(Math.abs(now - goal))} ${under === false ? '많아요 !' : '모자라요 !'}` : ' 안에 있어요 ✓'}</span>}{n === 0 && <span>이 기간에는 자료가 없어요</span>}</div>;
  }
  if (!rows.length) return <p className="bo-none">이 기간에는 자료가 없어요.</p>;
  if (kind === 'cohort') return <Cohort rows={rows} />;
  if (kind === 'funnel') return <Funnel rows={rows} />;
  return kind === 'bar' ? <Bars rows={rows} zero={zero} floor={floor} /> : <Lines rows={rows} zero={zero} join={join} wide={wide} goal={goal} />;
}
