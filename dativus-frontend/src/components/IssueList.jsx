import { ISSUE_COLOR } from '../utils/issueColor';

/** 봐주기에서 찾은 문제 목록. 펼치면 언제 문제가 되는지·고치는 법·까닭. where: 문제가 있는 곳의 이름, onPick: 펼친 것(닫으면 null) */
export default function IssueList({ issues, title, where, onPick }) {
  if (!issues?.length) return null;
  return (
    <div className="erd-issues">
      <strong>{title} {issues.length}개</strong>
      {issues.map((f, i) => (
        <details key={`${where(f)}-${f.what}-${i}`} onToggle={e => onPick?.(e.currentTarget.open ? f : null)}>
          <summary><span style={{ color: ISSUE_COLOR[f.level] }}>● {f.level}</span> <code>{where(f)}</code> {f.what}</summary>
          <p>{f.when}</p>
          <pre>{f.fix}</pre>
          <p className="erd-why">{f.why}</p>
        </details>
      ))}
    </div>
  );
}
