import { useMemo, useState } from 'react';
import useRun from '../../hooks/useRun';
import { tellWhere, whereSql } from '../../utils/qualityLab';
import ResultTable from '../gym/ResultTable';
import Code from './Code';
import Failed from './Failed';

/** 숫자가 이상할 때 어디서 바뀌었는지 */
export default function Where({ ddl, table, date, sums, lab, incidents, day, ask, ready }) {
  const [id, setId] = useState(incidents.some(i => i.id === 'segment') ? 'segment' : ''), [metric, setMetric] = useState(''), now = incidents.find(i => i.id === id), sql = useMemo(() => whereSql(ddl, table, date, metric), [ddl, table, date, metric]);
  const steps = useMemo(() => (sql ? lab(now ? [now] : [], [day], [{ sql }], true) : null), [lab, now, day, sql]), out = useRun(steps, ask, ready);
  if (!sql) return <p>종류나 지역처럼 나눠 볼 칸이 없어서, 어디서 바뀌었는지 나눠 볼 수 없어요.</p>;
  return (
    <>
      <div className="mart-ask"><h2>어디서 바뀌었나</h2><label>볼 숫자 <select value={metric} onChange={e => setMetric(e.target.value)}><option value="">줄 수</option>{sums.map(c => <option key={c}>{c}</option>)}</select></label><label>낸 사고 <select value={id} onChange={e => setId(e.target.value)}><option value="">없음</option>{incidents.map(i => <option key={i.id} value={i.id}>{i.title}</option>)}</select></label></div>
      <p>전체가 줄었을 때 나눠 볼 수 있는 칸마다 쪼개어, 전체보다 유난히 많이 바뀐 곳부터 보여 줘요. 견주는 것은 지난 4주의 같은 요일이에요.</p>
      {!out && <p>나눠 보는 중…</p>}{out?.error && <Failed out={out} />}
      {out?.results && <><div className="gym-verdict dq-tell" role="status"><b>{tellWhere(out.results[0].rows)}</b></div><ResultTable {...out.results[0]} /></>}
      <h3 className="dq-gap">진짜 자료에서 돌릴 SQL</h3><p><code>:&apos;day&apos;</code>에 이상한 날을 넣으세요. psql에서는 <code>-v day=2026-12-25</code>로 줘요.</p><Code>{sql}</Code>
    </>
  );
}
