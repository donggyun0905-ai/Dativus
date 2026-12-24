import { Fragment, useState } from 'react';
import IssueList from './IssueList';
import { ISSUE_COLOR } from '../utils/issueColor';
import { stageMarks } from '../utils/flowMarks';

/** 캔버스의 데이터 흐름: 단계 상자를 화살표로 잇고, 빠진 것이 있는 단계에 개수를 단다. 설정 점검은 화살표 없이 서비스만 늘어놓는다 */
export default function FlowCard({ chart }) {
  const [picked, setPicked] = useState('');
  if (!Array.isArray(chart.stages)) return null;
  const marks = stageMarks(chart.issues);
  const missing = chart.issueTitle || '아직 말에 없던 것';
  return (
    <div className="flow-card">
      <strong className="flow-title">{chart.title}</strong>
      <div className="flow-line" role="img" aria-label={`${chart.arrows === false ? '살펴본 것' : '자료가 흐르는 순서'}: ${chart.stages.map(s => s.name).join(', ')}`}>
        {chart.stages.map((s, i) => (
          <Fragment key={`${s.name}-${i}`}>
            {i > 0 && chart.arrows !== false && <span className="flow-arrow" aria-hidden="true">→</span>}
            <div className={`flow-stage${picked === s.name ? ' picked' : ''}`}>
              <b>{s.name}</b><small>{s.role}</small>
              {marks[s.name] && <i style={{ background: ISSUE_COLOR[marks[s.name].level] }} title={`${missing} ${marks[s.name].count}개`}>{marks[s.name].count}</i>}
            </div>
          </Fragment>
        ))}
      </div>
      <IssueList issues={chart.issues} title={missing} where={f => f.stage} onPick={f => setPicked(f?.stage || '')} />
      {chart.done?.length > 0 && <p className="flow-done">✓ 이미 챙긴 것: {chart.done.join(', ')}</p>}
    </div>
  );
}
