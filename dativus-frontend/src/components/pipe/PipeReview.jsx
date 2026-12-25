import { ISSUE_COLOR } from '../../utils/issueColor';

const text = (s) => s.split(/(`[^`]+`)/).map((x, i) => (x.startsWith('`') && x.length > 2 ? <code key={i}>{x.slice(1, -1)}</code> : x));

function Issue({ f, name, ignored, onLook, onFix, onIgnore }) {
  return (
    <li>
      <p className="ed-what"><b style={{ color: ISSUE_COLOR[f.level] }}>{f.level}</b> <button type="button" className="ed-go" onClick={() => onLook(f.node)}>{name(f.node)}</button></p>
      <p className="ed-say">{text(f.what)}</p>
      <p>{text(f.when)}</p>
      {!ignored && f.fix && <p className="ed-hint">고치면: {text(f.doing)}</p>}
      <div className="ed-flags">
        {!ignored && f.fix && <button type="button" className="ed-main" onClick={() => onFix(f)}>고치기</button>}
        <button type="button" onClick={() => onIgnore(f.key, !ignored)}>{ignored ? '다시 보기' : '넘어가기'}</button>
      </div>
      <details><summary>왜 문제인가</summary><p>{text(f.why)}</p></details>
    </li>
  );
}

/** 오른쪽 "점검" 칸 */
export default function PipeReview({ open, skipped, unfinished, ...on }) {
  return (
    <div className="ed-side pp-side">
      {unfinished > 0 && <p className="ed-hint">덜 된 상자 {unfinished}개는 다 채우면 살펴볼게요.</p>}
      {!open.length && !unfinished && <p><b>자주 생기는 문제는 보이지 않아요.</b><br /><span className="ed-hint">흔한 실수만 보는 점검이에요. 숫자의 뜻이 맞는지는 직접 확인해 주세요.</span></p>}
      <ul className="ed-issues">{open.map(f => <Issue key={f.key} f={f} {...on} />)}</ul>
      {skipped.length > 0 && <details className="ed-skipped"><summary>넘어간 것 {skipped.length}개</summary><ul className="ed-issues">{skipped.map(f => <Issue key={f.key} f={f} ignored {...on} />)}</ul></details>}
    </div>
  );
}
