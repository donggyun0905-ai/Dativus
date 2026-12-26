import { flowOf } from '../../utils/pipeFlow';

const W = 186, H = 64, GX = 46, GY = 22, COLOR = { 위험: '#b91c1c', 주의: '#b45309', 제안: '#1d4ed8' };
const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s), when = (s) => ({ day: `매일 ${s?.at || '06:00'}`, week: `월요일 ${s?.at || '06:00'}`, none: '직접 돌릴 때만', after: '앞의 것이 끝나면' }[s?.every || 'day']);

/** 파이프라인끼리의 흐름: 왼쪽이 채운 표를 오른쪽이 읽는다 */
export default function FlowMap({ items, onOpen, onFix, busy }) {
  const flow = flowOf(items), tied = new Set(flow.links.flatMap(l => [l.from, l.to])), cols = flow.levels.map(l => l.filter(i => tied.has(i))).filter(l => l.length), spot = new Map();
  cols.forEach((l, x) => l.forEach((id, y) => spot.set(id, { x: 10 + x * (W + GX), y: 10 + y * (H + GY) })));
  const width = Math.max(1, cols.length) * (W + GX) - GX + 20, height = Math.max(1, ...cols.map(l => l.length)) * (H + GY) - GY + 20, bad = new Map(); flow.issues.forEach(i => i.ids.forEach(id => { if (!bad.has(id)) bad.set(id, i.level); }));
  return (
    <section className="pf">
      <h2>파이프라인끼리의 흐름</h2>
      {!tied.size ? <p>아직 이어진 것이 없어요. 한 파이프라인이 저장한 표를 다른 파이프라인에서 읽으면 저절로 이어져요.</p> : (
        <div className="pf-map" tabIndex={0} role="region" aria-label="파이프라인 흐름 그림"><svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} fontFamily="'Apple SD Gothic Neo','Malgun Gothic','Noto Sans KR',sans-serif">
          {flow.links.map(l => { const a = spot.get(l.from), b = spot.get(l.to), x1 = a.x + W, y1 = a.y + H / 2, x2 = b.x, y2 = b.y + H / 2, m = (x1 + x2) / 2; return <g key={l.from + l.to}><path d={`M${x1} ${y1} C${m} ${y1} ${m} ${y2} ${x2} ${y2}`} fill="none" stroke="#6366f1" strokeWidth="1.8" /><path d={`M${x2 - 8} ${y2 - 5} L${x2} ${y2} L${x2 - 8} ${y2 + 5}`} fill="none" stroke="#6366f1" strokeWidth="1.8" /><title>{l.tables.join(', ')}</title></g>; })}
          {[...spot].map(([id, p]) => { const x = items.find(i => i.id === id); return (
            <g key={id} transform={`translate(${p.x} ${p.y})`} style={{ cursor: 'pointer' }} role="link" tabIndex={0} onClick={() => onOpen(id)} onKeyDown={e => e.key === 'Enter' && onOpen(id)}>
              <rect width={W} height={H} rx="9" fill="#fff" stroke={COLOR[bad.get(id)] || '#94a3b8'} strokeWidth={bad.has(id) ? 2 : 1.2} />
              <text x="12" y="21" fontSize="13" fontWeight="700" fill="#1e293b">{cut(x.title, 20)}</text><text x="12" y="38" fontSize="11.5" fill="#55607a">{when(x.schedule)}</text><text x="12" y="54" fontSize="11.5" fill="#166534">{cut(x.saves.length ? `→ ${x.saves.join(', ')}` : '저장하는 표 없음', 28)}</text>
            </g>); })}
        </svg></div>)}
      {flow.issues.length > 0 && <ul className="pf-issues">{flow.issues.map(i => <li key={i.what + i.ids.join()}><b style={{ color: COLOR[i.level] }}>{i.level}</b><div><p><b>{i.what}</b></p><p>{i.when}</p>{i.fix && <button disabled={busy} onClick={() => onFix(i)}>{i.doing}</button>}</div></li>)}</ul>}
      {tied.size > 0 && !flow.issues.length && <p>순서가 잘 지켜지고 있어요.</p>}
    </section>
  );
}
