import { KINDS, TYPES, brief } from '../../utils/pipe';
import { sameRows, show, sourceKey } from '../../utils/pipeRun';

const MAX = 60;
const num = (k) => k === 'int' || k === 'num';

/** 표 하나. mark(줄) → '' | lost | new | dup */
function Grid({ title, cols, rows, mark = () => '', fresh = [], note }) {
  return (
    <figure className="pp-grid">
      <figcaption><b>{title}</b> {note || `${rows.length}줄`}</figcaption>
      <div><table>
        <thead><tr>{cols.map(c => <th key={c.name} className={`${num(c.kind) ? 'n' : ''}${fresh.includes(c.name) ? ' fresh' : ''}`} title={TYPES[c.kind]}>{c.name}</th>)}</tr></thead>
        <tbody>
          {rows.slice(0, MAX).map((r, i) => <tr key={i} className={mark(r, i)}>{cols.map(c => <td key={c.name} className={num(c.kind) ? 'n' : ''}>{r[c.name] === null || r[c.name] === undefined ? <i>비어 있음</i> : show(c.kind, r[c.name])}</td>)}</tr>)}
          {!rows.length && <tr><td colSpan={cols.length || 1}><i>한 줄도 없어요</i></td></tr>}
        </tbody>
      </table></div>
      {rows.length > MAX && <p className="ed-hint">앞의 {MAX}줄만 보여요.</p>}
    </figure>
  );
}

/** 읽는 상자의 예시: 고칠 수 있다 */
function Editable({ node, raw, step, sources, bad, onRows }) {
  const key = sourceKey(node), cols = node.conf.columns, lost = new Set(step.lost), set = (i, name, v) => onRows(key, raw.map((r, k) => (k === i ? { ...r, [name]: v } : r)));
  return (
    <figure className="pp-grid wide">
      <figcaption><b>예시 데이터</b> {raw.length}줄 가운데 {step.rows.length}줄을 읽어요{lost.size > 0 && ' (흐린 줄은 다른 날이라 안 읽어요)'}</figcaption>
      <div><table>
        <thead><tr>{cols.map(c => <th key={c.name} className={num(c.kind) ? 'n' : ''}>{c.name}</th>)}<th /></tr></thead>
        <tbody>{raw.map((r, i) => (
          <tr key={i} className={lost.has(sources[key][i]) ? 'skip' : ''}>
            {cols.map(c => <td key={c.name}><input value={r[c.name] ?? ''} className={num(c.kind) ? 'n' : ''} aria-label={`${i + 1}번째 줄 ${c.name}`} aria-invalid={bad.has(`${key}|${i}|${c.name}`)} title={bad.has(`${key}|${i}|${c.name}`) ? `${TYPES[c.kind]}(으)로 읽을 수 없어서 빈 값으로 쳐요` : undefined} placeholder="비어 있음" onChange={e => set(i, c.name, e.target.value)} /></td>)}
            <td><button type="button" aria-label={`${i + 1}번째 줄 빼기`} onClick={() => onRows(key, raw.filter((_, k) => k !== i))}>×</button></td>
          </tr>))}
        </tbody>
      </table></div>
      <button type="button" disabled={raw.length >= 50} onClick={() => onRows(key, [...raw, { ...(raw.at(-1) || Object.fromEntries(cols.map(c => [c.name, '']))) }])}>+ 줄 (마지막 줄 베끼기)</button>
    </figure>
  );
}

function Saved({ node, cols, run }) {
  const [before, once, twice] = run.tables.map(t => t[node.conf.table] || []), same = sameRows(once, twice), key = (r) => JSON.stringify(r);
  const had = new Set(before.map(key)), left = new Set(once.map(key)), dated = cols.find(c => c.kind === 'date' || c.kind === 'time');
  const gone = before.filter(r => !left.has(key(r))), wiped = node.conf.mode === 'all' && gone.length > 0 && dated && !gone.some(r => once.some(o => o[dated.name] === r[dated.name]));
  const count = new Map(), dup = (r) => { const k = key(r); count.set(k, (count.get(k) || 0) + 1); return !same && count.get(k) > once.filter(o => key(o) === k).length ? 'dup' : ''; };
  return (
    <>
      {run.failed ? <p className="pp-verdict bad" role="status">{run.failed.id === node.id ? `${run.failed.why}. ` : '앞의 검사에서 멈춰서 '}{run.failed.id === node.id ? '파이프라인이 여기서 멈추고, 저장한 것도 모두 없던 일이 돼요.' : '아무것도 저장하지 않았어요.'}</p>
        : <p className={`pp-verdict${same && !wiped ? '' : ' bad'}`} role="status">{!same ? `두 번 돌리면 ${once.length}줄이 ${twice.length}줄이 돼요. 같은 줄이 또 쌓였어요.` : wiped ? '어제까지 쌓은 줄이 사라졌어요.' : '두 번 돌려도 결과가 같아요.'}</p>}
      <div className="pp-grids">
        <Grid title="어제까지" cols={cols} rows={before} mark={r => (left.has(key(r)) ? '' : 'lost')} />
        <Grid title="오늘 한 번 돌린 뒤" cols={cols} rows={once} mark={r => (had.has(key(r)) ? '' : 'new')} />
        <Grid title="한 번 더 돌린 뒤" cols={cols} rows={twice} mark={dup} />
      </div>
    </>
  );
}

/** 아래 칸: 예시 데이터가 고른 상자에서 어떻게 바뀌는지 */
export default function RunTray({ doc, at, node, run, raw, sources, bad, day, edited, onDay, onRows, onReset, onPick, onClose }) {
  const info = node && at[node.id], step = node && run.at[node.id], kind = node && KINDS[node.kind];
  const from = (p) => ({ cols: at[info.from[p]].cols, rows: run.at[info.from[p]].rows });
  let body;
  if (!node) {
    const done = doc.nodes.filter(n => run.at[n.id]);
    body = <><p>상자를 누르면 그 단계 앞뒤의 표가 여기에 보여요.</p>{done.length > 0 && <ol className="pp-flow">{done.sort((a, b) => a.x - b.x).map(n => <li key={n.id}><button type="button" onClick={() => onPick(n.id)}>{n.name || brief(n) || KINDS[n.kind].name}<b>{run.at[n.id].rows.length}줄</b></button></li>)}</ol>}</>;
  } else if (!step) body = <p>{info.errors[0] || '앞 상자를 먼저 고쳐 주세요'}. 고치면 바로 돌려 볼게요.</p>;
  else if (kind.group === '가져오기') body = <Editable node={node} raw={raw[sourceKey(node)] || []} step={step} sources={sources} bad={bad} onRows={onRows} />;
  else if (node.kind === 'check') body = (
    <>
      <p className={`pp-verdict${step.problems.length ? ' bad' : ''}`} role="status">{step.problems.length ? `여기서 멈춰요. ${step.problems.join(', ')}` : '모두 통과했어요.'}</p>
      <div className="pp-grids"><Grid title="검사한 것" {...from('in')} mark={r => (step.bad.has(r) ? 'dup' : '')} /></div>
    </>
  );
  else if (node.kind === 'save') body = <Saved node={node} cols={info.cols} run={run} />;
  else {
    const lost = new Set(step.lost), main = from(kind.inputs[0]), had = kind.inputs.flatMap(p => at[info.from[p]].cols.map(c => c.name));
    const why = { filter: '조건에 안 맞아 빠진 줄', dedupe: '중복이라 빠진 줄', join: '짝이 없어 빠진 줄' }[node.kind];
    body = (
      <div className="pp-grids">
        <Grid title={node.kind === 'join' ? '왼쪽 표' : '들어온 것'} cols={main.cols} rows={main.rows} mark={r => (lost.has(r) ? 'lost' : '')} note={lost.size ? `${main.rows.length}줄 · ${why} ${lost.size}` : undefined} />
        {node.kind === 'join' && <Grid title="오른쪽 표" {...from('right')} />}
        <Grid title="나간 것" cols={info.cols} rows={step.rows} fresh={info.cols.map(c => c.name).filter(c => !had.includes(c))} />
      </div>
    );
  }
  return (
    <section className="pp-tray" aria-label="예시 데이터로 보기">
      <header>
        <b>{node ? node.name || brief(node) || kind.name : '예시 데이터로 보기'}</b>
        <label>처리하는 날<input type="date" value={day} onChange={e => e.target.value && onDay(e.target.value)} /></label>
        {edited && <button type="button" onClick={onReset}>처음 예시로</button>}
        <button type="button" onClick={onClose} aria-label="예시 데이터 닫기">×</button>
      </header>
      <div className="pp-tray-body">{body}</div>
    </section>
  );
}
