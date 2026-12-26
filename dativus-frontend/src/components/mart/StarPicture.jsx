const W = 236, HEAD = 46, ROW = 20, GAP = 26, MID = 270, SPACE = 120;
const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s), high = (rows) => HEAD + rows.length * ROW + 10;

function Box({ x, y, w, title, sub, rows, fact }) {
  const h = high(rows);
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect width={w} height={h} rx="8" fill="#fff" stroke={fact ? '#4338ca' : '#94a3b8'} strokeWidth={fact ? 2 : 1} />
      <path d={`M0 ${HEAD} V8 a8 8 0 0 1 8 -8 H${w - 8} a8 8 0 0 1 8 8 V${HEAD} Z`} fill={fact ? '#4338ca' : '#e2e8f0'} />
      <text x="11" y="19" fontSize="13" fontWeight="700" fill={fact ? '#fff' : '#1e293b'}>{cut(title, 30)}</text>
      <text x="11" y="36" fontSize="11.5" fill={fact ? '#e0e7ff' : '#475569'}>{cut(sub, 30)}</text>
      {rows.map((r, i) => (
        <g key={r.n} transform={`translate(0 ${HEAD + 5 + i * ROW})`}>
          {r.kind === 'sum' && <rect x="4" width={w - 8} height={ROW} rx="4" fill="#ecfdf3" />}
          <text x="11" y="14" fontSize="12" fontWeight={r.kind ? 600 : 400} fill="#1e293b">{cut(r.n, 24)}</text>
          <text x={w - 11} y="14" fontSize="11" textAnchor="end" fill={r.kind === 'sum' ? '#166534' : '#55607a'}>{r.tag}</text>
        </g>
      ))}
    </g>
  );
}

/** 가운데 기록 표, 둘레에 설명 표 */
export default function StarPicture({ mart: m }) {
  const f = m.fact, factRows = [...(f.date ? [{ n: 'date_key', kind: 'key', tag: '언제' }] : []), ...f.links.map(l => ({ n: l.n, kind: 'key', tag: cut(l.d.says, 8) })), ...f.attrs.map(c => ({ n: c.n, tag: c.id ? '번호' : '' })), ...f.dates.map(c => ({ n: c.n, tag: '날짜' })), ...f.measures.map(x => ({ n: x.n, kind: x.add ? 'sum' : '', tag: x.add ? '더하기' : x.add === false ? '더하지 말 것' : '숫자' }))];
  const dims = [...(f.date ? [{ table: m.dimDate, says: '날짜', rows: ['date_key', 'full_date', 'month_start', 'weekday_name', 'is_weekend'].map((n, i) => ({ n, kind: i ? '' : 'key', tag: '' })), keys: ['date_key'] }] : []),
    ...m.dims.map(d => ({ table: d.table, says: `${d.says}${d.folded.length ? ` + ${d.folded.join(', ')}` : ''}`, rows: [{ n: d.key, kind: 'key', tag: '' }, { n: d.natural, tag: '원래 번호' }, ...d.cols.slice(0, 7).map(c => ({ n: c.n, tag: '' })), ...(d.cols.length > 7 ? [{ n: `… 외 ${d.cols.length - 7}칸`, tag: '' }] : []), ...(d.history ? [{ n: 'valid_from ~ valid_to', tag: '이력' }] : [])], keys: f.links.filter(l => l.d === d).map(l => l.n) }))];
  const sides = [[], []], tall = [0, 0];
  for (const d of dims) { const s = tall[0] <= tall[1] ? 0 : 1; sides[s].push({ ...d, y: tall[s] }); tall[s] += high(d.rows) + GAP; }
  const height = Math.max(high(factRows), ...tall.map(t => t - GAP)) + 40, width = W * 2 + MID + SPACE * 2 + 40, fx = 20 + W + SPACE, fy = (height - high(factRows)) / 2, shift = (s) => (height - (tall[s] - GAP)) / 2;
  return (
    <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} role="img" aria-label={`${f.table} 둘레에 ${dims.map(d => d.table).join(', ')}`} fontFamily="'Apple SD Gothic Neo','Malgun Gothic','Noto Sans KR',sans-serif">
      {sides.map((list, s) => list.flatMap(d => d.keys.map(k => { const i = factRows.findIndex(r => r.n === k), y1 = fy + HEAD + 5 + i * ROW + ROW / 2, x1 = s ? fx + MID : fx, y2 = d.y + shift(s) + HEAD + 15, x2 = s ? fx + MID + SPACE : 20 + W, m1 = (x1 + x2) / 2; return <path key={k} d={`M${x1} ${y1} C${m1} ${y1} ${m1} ${y2} ${x2} ${y2}`} fill="none" stroke="#6366f1" strokeWidth="1.6" />; })))}
      <Box fact x={fx} y={fy} w={MID} title={f.table} sub={`한 줄 = ${f.says} 하나`} rows={factRows} />
      {sides.map((list, s) => list.map(d => <Box key={d.table} x={s ? fx + MID + SPACE : 20} y={d.y + shift(s)} w={W} title={d.table} sub={d.says} rows={d.rows} />))}
    </svg>
  );
}
