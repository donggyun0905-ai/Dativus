import { useState } from 'react';
import { CHANGES } from '../../utils/cloudPlan';

const WORD = { update: '고치기', replace: '지우고 새로 만들기' };
/** Terraform이 보여 주는 계획의 모양 */
export function PlanText({ c }) {
  const lines = c.kind === 'replace' ? [`# ${c.main} must be replaced`, `-/+ resource "${c.main.split('.')[0]}" "${c.main.split('.')[1]}" {`] : [`# ${c.main} will be updated in-place`, `~ resource "${c.main.split('.')[0]}" "${c.main.split('.')[1]}" {`];
  return <pre className={`cl-plan ${c.lost ? 'lost' : ''}`}>{lines.join('\n')}{`\n    ${c.line}\n  }`}{c.others ? `\n\n(따라서 바뀌는 것 ${c.others}개 더)` : ''}</pre>;
}
export default function Plan() {
  const [id, setId] = useState(CHANGES[0].id), c = CHANGES.find(x => x.id === id);
  return (
    <>
      <p>Terraform은 적용하기 전에 무엇이 바뀌는지 보여 줘요. 가장 중요한 낱말은 <b>must be replaced</b>예요. 고치는 것이 아니라 지우고 새로 만든다는 뜻이에요.</p>
      <div className="dq-incidents" role="group" aria-label="바꿀 것">{CHANGES.map(x => <button key={x.id} aria-pressed={x === c} onClick={() => setId(x.id)}>{x.say}</button>)}</div>
      <div className={`gym-verdict ${c.lost ? 'no' : 'ok'}`} role="status"><b>{WORD[c.kind]}{c.lost ? ': 데이터를 잃어요' : ''}</b><p>{c.why}</p></div>
      <PlanText c={c} />
      <p className="bd-note">진짜 Terraform 1.14로 하나씩 바꿔 계획을 세워 본 결과예요. AWS는 흉내 내는 서버를 썼어요. 공급자의 판이 바뀌면 달라질 수 있으니, 늘 직접 계획을 읽으세요.</p>
    </>
  );
}
