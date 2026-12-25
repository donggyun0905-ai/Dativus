import { ISSUE_COLOR } from '../../utils/issueColor';
import { issueKey } from '../../hooks/useErdReview';

const LEVELS = ['위험', '주의', '제안'];
const text = (s) => s.split(/(`[^`]+`)/).map((x, i) => (x.startsWith('`') && x.length > 2 ? <code key={i}>{x.slice(1, -1)}</code> : x));

function Issue({ f, onLook, onFix, onIgnore, ignored }) {
  return (
    <li>
      <p className="ed-what"><b style={{ color: ISSUE_COLOR[f.level] }}>{f.level}</b> <button type="button" className="ed-go" onClick={() => onLook(f.table, f.column)}>{f.column ? `${f.table}.${f.column}` : f.table}</button></p>
      <p className="ed-say">{text(f.what)}</p>
      {!ignored && f.acts.length > 0 && <p className="ed-hint">{text(f.doing)}</p>}
      <div className="ed-flags">
        {!ignored && f.acts.length > 0 && <button type="button" className="ed-main" onClick={() => onFix(f)}>고치기</button>}
        <button type="button" onClick={() => onIgnore(f, !ignored)}>{ignored ? '다시 보기' : '넘어가기'}</button>
      </div>
      <details>
        <summary>언제 문제가 되나</summary>
        <p>{text(f.when)}</p>
        <pre>{f.fix.replaceAll('`', '')}</pre>
        <p className="ed-hint">{text(f.why)}</p>
      </details>
    </li>
  );
}

/** 오른쪽 "점검" 칸 */
export default function ReviewPane({ review, open, skipped, broken, empty, ...on }) {
  if (empty) return <div className="ed-side"><p className="ed-hint">표를 만들면 여기서 바로 점검해요.</p></div>;
  return (
    <div className="ed-side">
      {broken && <p className="ed-hint">SQL을 마저 쓰면 다시 점검해요. 아래는 방금 전 결과예요.</p>}
      {review.failed && <p className="ed-hint" role="status">지금은 점검하지 못했어요. 고치면 다시 해 볼게요.</p>}
      {!open.length && !review.checking && !review.failed && <p><b>자주 생기는 문제는 보이지 않아요.</b><br /><span className="ed-hint">흔한 실수만 보는 점검이에요. 서비스의 규칙에 맞는지는 직접 확인해 주세요.</span></p>}
      <ul className="ed-issues">{LEVELS.flatMap(l => open.filter(f => f.level === l)).map(f => <Issue key={issueKey(f)} f={f} {...on} />)}</ul>
      {skipped.length > 0 && <details className="ed-skipped"><summary>넘어간 것 {skipped.length}개</summary><ul className="ed-issues">{skipped.map(f => <Issue key={issueKey(f)} f={f} ignored {...on} />)}</ul></details>}
    </div>
  );
}
