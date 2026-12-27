import { GRAINS, KINDS, factOf, factTables, goneOf, pickOf, reviewCard, titleOf } from '../../utils/board';

/** 고른 카드 하나를 고친다 */
export default function Editor({ ddl, card, board, got, sql, onChange, onBoard, onDrop, onMove }) {
  const f = factOf(ddl, card.fact); if (!f) return <p>ERD에서 이 표가 없어졌거나 날짜 칸이 없어요. <button className="ed-del" onClick={onDrop}>카드 지우기</button></p>;
  const { m, by, split, state } = pickOf(f, card), tips = reviewCard(f, card, board, got), gone = goneOf(f), pick = (text, value, list, change) => <label className="st-set">{text} <select value={value} onChange={e => change(e.target.value)}>{list.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>;
  return (
    <div className="bo-edit">
      <h2>카드 고치기</h2>
      <label className="st-set">제목 <input value={card.title || ''} maxLength={80} placeholder={titleOf(f, card)} onChange={e => onChange({ title: e.target.value })} /></label>
      {pick('모양', card.kind, Object.entries(KINDS).filter(([k]) => k !== 'bar' || f.dims.length), v => onChange({ kind: v, ...(v === 'bar' && !by ? { by: f.dims[0].id } : {}) }))}
      {pick('기록', card.fact, factTables(ddl).map(t => [t.table, t.says === t.table ? t.table : `${t.says} (${t.table})`]), v => { const g = factOf(ddl, v); onChange({ fact: v, measure: 'count', by: g.dims[0]?.id || '', split: '', skip: [], ...(card.kind === 'bar' && !g.dims.length ? { kind: 'number' } : {}) }); })}
      {pick('숫자', m.id, f.measures.map(x => [x.id, x.says]), v => onChange({ measure: v }))}
      {card.kind === 'bar' && by && pick('무엇별로', by.id, f.dims.map(d => [d.id, d.says]), v => onChange({ by: v }))}
      {card.kind === 'bar' && pick('위에서', card.top || 8, [3, 5, 8, 12, 20].map(n => [n, `${n}개`]), v => onChange({ top: Number(v) }))}
      {card.kind === 'line' && pick('묶는 단위', card.grain || 'day', Object.entries(GRAINS), v => onChange({ grain: v }))}
      {card.kind === 'line' && f.dims.length > 0 && pick('나눠 그리기', split?.id || '', [['', '하나로'], ...f.dims.map(d => [d.id, `${d.says}별`])], v => onChange({ split: v }))}
      {state && gone.length > 0 && <label className="st-check"><input type="checkbox" checked={!!card.skip?.length} onChange={e => onChange({ skip: e.target.checked ? gone : [] })} /> {gone.join(', ')} 빼기</label>}
      {card.kind !== 'number' && <label className="st-check"><input type="checkbox" checked={card.zero !== false} onChange={e => onChange({ zero: e.target.checked })} /> 축을 0부터</label>}
      <div className="dq-row"><button onClick={() => onMove(-1)}>앞으로</button><button onClick={() => onMove(1)}>뒤로</button><button className="ed-del" onClick={onDrop}>지우기</button></div>
      <h2>살펴볼 것</h2>
      {tips.length ? <ul className="st-tips">{tips.map(t => <li key={t.what}><i>{t.level}</i><b>{t.what}</b><p>{t.why}</p>{t.fix && <button onClick={() => (t.whole ? onBoard : onChange)(t.fix)}>{t.doing}</button>}</li>)}</ul> : <p>속을 만한 곳이 없어요.</p>}
      <details><summary>이 카드의 SQL</summary><pre className="bo-sql">{sql}</pre></details>
    </div>
  );
}
