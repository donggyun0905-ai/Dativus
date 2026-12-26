const shown = (v) => (v === null ? <i>비어 있음</i> : typeof v === 'boolean' ? (v ? '참' : '거짓') : String(v));

/** 돌린 결과. rows는 앞 200줄까지, count는 모두 몇 줄인지 */
export default function ResultTable({ cols, rows, count = rows.length, none, changed }) {
  if (none) return <p className="gym-count">{changed ? `${changed}줄을 바꿨다가 처음 자료로 되돌렸어요. 바뀐 모습을 보려면 바로 뒤에 SELECT를 이어 적으세요.` : '돌렸어요. 뽑은 결과는 없어요.'}</p>;
  return (
    <>
      <p className="gym-count">{count.toLocaleString()}줄{count > rows.length ? ` 가운데 앞 ${rows.length}줄` : ''}</p>
      <div className="gym-table" tabIndex={0} role="region" aria-label="결과 표">
        <table>
          <thead><tr>{cols.map((c, i) => <th key={i}>{c}</th>)}</tr></thead>
          <tbody>{rows.map((r, k) => <tr key={k}>{r.map((v, i) => <td key={i} className={typeof v === 'number' || (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v)) ? 'num' : ''}>{shown(v)}</td>)}</tr>)}</tbody>
        </table>
      </div>
    </>
  );
}
