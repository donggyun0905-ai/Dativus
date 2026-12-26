import { useMemo, useState } from 'react';
import useRun from '../../hooks/useRun';
import { lastDays } from '../../utils/qualityLab';
import { readHistory } from '../../utils/qualityPlan';
import Failed from './Failed';

const short = (d) => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`, num = (v) => (v === null || Number.isNaN(v) ? '-' : v.toLocaleString(undefined, { maximumFractionDigits: 1 }));

/** 검사 하나의 값이 날마다 어떻게 바뀌었나 */
function Line({ row, days }) {
  const [at, setAt] = useState(null), pts = days.map((d, i) => ({ d, i, r: row.days[d] })).filter(p => p.r && p.r.value !== null), W = 640, H = 170, L = 58, B = 24, top = 12;
  if (pts.length < 2) return <p>그릴 만큼 값이 없어요.</p>;
  const vs = pts.map(p => p.r.value), hi = Math.max(...vs, 0), lo = Math.min(...vs, 0), x = (i) => L + (i * (W - L - 14)) / Math.max(days.length - 1, 1), y = (v) => top + ((hi - v) * (H - top - B)) / ((hi - lo) || 1), now = pts.find(p => p.i === at);
  return (
    <figure className="dq-line" onMouseLeave={() => setAt(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${row.title}의 날마다 값. 가장 작은 값 ${num(Math.min(...vs))}, 가장 큰 값 ${num(Math.max(...vs))}. 자세한 값은 아래 표에 있어요.`}>
        {[...new Set([hi, lo])].map(v => <g key={v}><line x1={L} x2={W - 14} y1={y(v)} y2={y(v)} stroke="#e5e9f0" /><text x={L - 8} y={y(v) + 4} textAnchor="end">{num(v)}</text></g>)}
        {days.map((d, i) => (i % Math.ceil(days.length / 7) === 0 ? <text key={d} x={x(i)} y={H - 5} textAnchor="middle">{short(d)}</text> : null))}
        {now && <line x1={x(now.i)} x2={x(now.i)} y1={top} y2={H - B} stroke="#94a3b8" strokeDasharray="3 3" />}
        <polyline points={pts.map(p => `${x(p.i)},${y(p.r.value)}`).join(' ')} fill="none" stroke="#4338ca" strokeWidth="2" strokeLinejoin="round" />
        {pts.map(p => (p.r.ok ? <circle key={p.d} cx={x(p.i)} cy={y(p.r.value)} r="4" fill="#4338ca" stroke="#fff" strokeWidth="2" /> : <path key={p.d} d={`M${x(p.i)} ${y(p.r.value) - 7}l7 12h-14z`} fill="#c2410c" stroke="#fff" strokeWidth="1.5" />))}
        {days.map((d, i) => <rect key={d} x={x(i) - (W - L) / days.length / 2} y="0" width={(W - L) / days.length} height={H} fill="transparent" onMouseEnter={() => setAt(i)} />)}
      </svg>
      <figcaption>{now ? `${short(now.d)}: ${num(now.r.value)}. ${now.r.said}` : '점은 괜찮은 날, 세모는 울린 날이에요. 마우스를 올리면 그날의 값이 보여요.'}</figcaption>
    </figure>
  );
}

/** 검사 × 날 */
function Grid({ rows, many }) {
  const days = [...new Set(rows.map(r => r.day))].sort().slice(-31), by = new Map();
  for (const r of rows) { const k = `${r.table}\n${r.id}`; if (!by.has(k)) by.set(k, { k, table: r.table, title: r.title, days: {} }); by.get(k).days[r.day] = r; }
  const list = [...by.values()], [pick, setPick] = useState(''), now = list.find(r => r.k === pick) || list.find(r => Object.values(r.days).some(x => !x.ok)) || list[0], bad = rows.filter(r => !r.ok && days.includes(r.day)).length;
  if (!now) return <p>기록이 없어요.</p>;
  return (
    <>
      <p>{days.length}일 동안 {bad ? `${bad}번 울렸어요.` : '한 번도 울리지 않았어요.'} 줄을 누르면 날마다의 값이 보여요.</p>
      <div className="gym-table dq-grid" tabIndex={0} role="region" aria-label="날마다의 검사 결과"><table><thead><tr><th>검사</th>{days.map(d => <th key={d}>{short(d)}</th>)}</tr></thead>
        <tbody>{list.map(r => <tr key={r.k} className={r === now ? 'on' : ''}><th><button aria-pressed={r === now} onClick={() => setPick(r.k)}>{many && <small>{r.table} </small>}{r.title}</button></th>{days.map(d => { const x = r.days[d]; return <td key={d} className={x ? (x.ok ? 'ok' : 'bad') : ''} title={x ? x.said : '돌리지 않은 날'}>{x ? (x.ok ? '✓' : '!') : ''}</td>; })}</tr>)}</tbody></table></div>
      <h3>{now.title}</h3><Line key={now.k} row={now} days={days} />
      <div className="gym-table dq-days"><table><thead><tr><th>날</th><th>값</th><th>결과</th></tr></thead><tbody>{[...days].reverse().map(d => now.days[d]).filter(Boolean).map(r => <tr key={r.day}><td>{r.day}</td><td className="num">{num(r.value)}</td><td>{r.ok ? '' : '! '}{r.said}</td></tr>)}</tbody></table></div>
    </>
  );
}

export default function Past({ table, lab, incidents, checks, day, ask, ready }) {
  const [id, setId] = useState(incidents.some(i => i.id === 'gap') ? 'gap' : ''), [file, setFile] = useState(null), [no, setNo] = useState(''), now = incidents.find(i => i.id === id), on = useMemo(() => checks.filter(c => c.on), [checks]), days = useMemo(() => lastDays(day, 14), [day]);
  const steps = useMemo(() => (on.length && !file ? lab(now ? [now] : [], days, on) : null), [lab, now, days, on, file]), out = useRun(steps, ask, ready);
  const rows = useMemo(() => out?.results?.map((r, i) => { const c = on[i % on.length], [value, ok, said] = r.rows[0]; return { day: days[Math.floor(i / on.length)], table, id: c.id, title: c.title, value: value === null ? null : Number(value), ok, said }; }), [out, on, days, table]);
  const open = async (f) => { if (!f) return; try { if (f.size > 20e6) throw new Error('파일이 너무 커요 (20MB까지).'); setFile({ name: f.name, rows: readHistory(await f.text()) }); setNo(''); } catch (e) { setNo(e.message); } };
  return (
    <>
      <div className="mart-ask"><h2>{file ? file.name : '지난 2주 (예시 데이터)'}</h2>
        {!file && <label>낸 사고 <select value={id} onChange={e => setId(e.target.value)}><option value="">없음</option>{incidents.map(i => <option key={i.id} value={i.id}>{i.title}</option>)}</select></label>}
        {file ? <button onClick={() => setFile(null)}>예시로 돌아가기</button> : <label className="dq-file">내 기록 열기 <input type="file" accept=".json,application/json" onChange={e => { open(e.target.files[0]); e.target.value = ''; }} /></label>}</div>
      {no && <p role="alert" className="dq-no">{no}</p>}
      {!file && <p>진짜로 돌린 기록은 <code>python quality.py --export dq_history.json</code>으로 뽑아 여기서 열 수 있어요. 파일은 서버로 보내지 않아요.</p>}
      {!file && !on.length && <p>켜 둔 검사가 없어요.</p>}{!file && on.length > 0 && !out && <p>14일 치를 돌려 보는 중…</p>}{!file && out?.error && <Failed out={out} checks={on} />}
      {file ? <Grid key={file.name} rows={file.rows} many /> : rows && <Grid key={id} rows={rows} />}
    </>
  );
}
