import { COLS, KEYS, PARTS, QUERIES } from '../../utils/clickSim';

export function ClickSettings({ cfg, lock = [], onChange }) {
  const set = (i, v) => { const o = [...cfg.order]; if (v) o[i] = v; else o.splice(i); onChange({ order: [...new Set(o)] }); };
  return (
    <>
      <section><h2>저장하는 순서 (ORDER BY)</h2>{[0, 1, 2, 3].map(i => i <= cfg.order.length && <label key={i} className="st-set">{i + 1}번째 <select value={cfg.order[i] || ''} disabled={lock.includes('order')} onChange={e => set(i, e.target.value)}><option value="">{i ? '없음' : '정하지 않음'}</option>{Object.entries(KEYS).filter(([k]) => k === cfg.order[i] || !cfg.order.includes(k)).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label>)}</section>
      <section><h2>폴더로 나누기 (PARTITION BY)</h2><label className="st-set">나누는 단위 <select value={cfg.by} disabled={lock.includes('by')} onChange={e => onChange({ by: e.target.value })}>{Object.entries(PARTS).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label></section>
      <section><h2>덧붙이는 것</h2><label className="st-set">건너뛰기 색인 <select value={cfg.skip} disabled={lock.includes('skip')} onChange={e => onChange({ skip: e.target.value })}><option value="">없음</option><option value="event_id">이벤트 번호</option><option value="user_id">회원</option><option value="page">화면</option></select></label><label className="st-check"><input type="checkbox" checked={cfg.sum} disabled={lock.includes('sum')} onChange={e => onChange({ sum: e.target.checked })} /> 날마다 미리 더해 두기</label></section>
    </>
  );
}
const size = (b) => (b >= 1e6 ? `${(b / 1e6).toFixed(1)}MB` : `${Math.max(1, Math.round(b / 1e3))}KB`);
export function ClickView({ r, busy }) {
  const top = Math.max(...Object.values(r.sizes));
  return (
    <div className={busy ? 'bd-busy' : ''} aria-busy={busy}>
      <p>같은 100만 줄을 고른 순서로 놓고, 다섯 가지 질문이 얼마나 읽는지 셌어요. 작은 칸 하나가 8,192줄 묶음이에요. 진한 칸만 읽어요.</p>
      <ul className="bd-asks">{r.asks.map(a => { const q = QUERIES.find(x => x.id === a.id), part = a.rows / r.n; return (
        <li key={a.id}><header><b>{q.title}</b><small>{q.say}</small><span className={part > 0.5 ? 'bad' : part < 0.1 ? 'ok' : ''}>{a.fromSum ? `미리 더한 표에서 ${a.rows.toLocaleString()}줄` : `${a.all}묶음 가운데 ${a.grains}묶음 (${part >= 0.995 ? '전부' : `${Math.max(0.1, part * 100).toFixed(part < 0.1 ? 1 : 0)}%`})`}</span></header>
          {!a.fromSum && <div className="bd-grains" role="img" aria-label={`${a.all}묶음 가운데 ${a.grains}묶음을 읽음`}>{a.hit.map((h, i) => <span key={i}>{h.map((x, k) => <i key={k} className={x ? 'on' : ''} />)}</span>)}</div>}</li>); })}</ul>
      <h3>디스크 {size(r.total)} <small className="bd-dim">누르기 전 {size(r.raw)}, {(r.raw / r.total).toFixed(1)}배로 눌림</small></h3>
      <div className="bd-sizes">{Object.entries(r.sizes).sort((a, b) => b[1] - a[1]).map(([c, b]) => <div key={c}><span>{COLS[c][2]}</span><div><i style={{ width: `${(100 * b) / top}%` }} /></div><b>{size(b)}</b></div>)}</div>
    </div>
  );
}
