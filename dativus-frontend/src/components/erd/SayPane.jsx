import { ISSUE_COLOR } from '../../utils/issueColor';
import { issueKey } from '../../hooks/useErdReview';

const text = (s) => s.split(/(`[^`]+`)/).map((x, i) => (x.startsWith('`') && x.length > 2 ? <code key={i}>{x.slice(1, -1)}</code> : x));

/** 말로 부탁한 고침의 미리 보기. "적용"을 누르기 전에는 아무것도 바뀌지 않는다 */
export default function SayPane({ trial, worries, checking, onApply, onDrop }) {
  return (
    <section className="ed-side" aria-label="미리 보기">
      <h2>이렇게 바꿀게요</h2>
      <p className="ed-hint">“{trial.say}”</p>
      <ul className="ed-doing">{trial.doing.map((d, i) => <li key={i}>{text(d)}</li>)}</ul>
      {trial.note && <p className="ed-hint">{text(trial.note)}</p>}
      <div className="ed-flags ed-choose">
        <button type="button" className="ed-main" onClick={onApply} autoFocus={!trial.acts.some(a => a.op.startsWith('drop'))}>적용</button>
        <button type="button" onClick={onDrop}>그만두기</button>
      </div>
      {worries.length > 0 && (
        <>
          <h3>이렇게 바꾸면 새로 생길 수 있는 문제</h3>
          <ul className="ed-issues">{worries.map(f => (
            <li key={issueKey(f)}>
              <p className="ed-what"><b style={{ color: ISSUE_COLOR[f.level] }}>{f.level}</b> <code>{f.column ? `${f.table}.${f.column}` : f.table}</code></p>
              <p className="ed-say">{text(f.what)}</p>
              <p className="ed-hint">{text(f.when)}</p>
            </li>))}
          </ul>
          <p className="ed-hint">적용한 뒤 점검 칸에서 하나씩 고칠 수 있어요.</p>
        </>
      )}
      {checking && <p className="ed-hint">바꾼 뒤에 생길 문제를 살펴보는 중…</p>}
      <h3>SQL에서 달라지는 줄</h3>
      <pre className="ed-diff">{trial.diff.map((l, i) => <div key={i} className={l.sign === '+' ? 'plus' : l.sign === '-' ? 'minus' : ''}>{l.sign} {l.text}</div>)}</pre>
    </section>
  );
}
