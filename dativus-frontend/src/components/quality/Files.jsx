import { useMemo, useState } from 'react';
import { toQualityFiles } from '../../utils/qualityCode';
import { zip } from '../../utils/zip';
import Code from './Code';

const save = (files) => { const url = URL.createObjectURL(new Blob([zip(files)], { type: 'application/zip' })), a = document.createElement('a'); a.href = url; a.download = 'data_quality.zip'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); };
const NOTE = (n) => `# 데이터 지킴이\n\n표 ${n.tables.length}개, 검사 ${n.tables.reduce((s, t) => s + t.checks.length, 0)}개\n\n    pip install psycopg2-binary\n    export DATABASE_URL=postgresql://사용자:비밀번호@주소/DB\n    export ALERT_WEBHOOK=…            # 디스코드나 슬랙 웹훅. 비밀값이니 코드에 적지 마세요\n    python quality.py --test-alert     # 알림이 오는지 먼저 확인\n    python quality.py                  # 어제를 본다\n    python quality.py --quiet 2026-12-25 표이름 "휴무"   # 다를 줄 아는 날\n    python quality.py --rows 2026-12-25 표이름 검사이름   # 틀린 줄 보기\n    python quality.py --export dq_history.json\n\n표가 수백만 줄이면 날짜 칸에 인덱스가 있어야 빠릅니다. 하루 한 번 지난 8주를 읽습니다.\n\nAirflow에는 quality.py와 quality_dag.py를 dags 폴더에 함께 넣습니다.\ndbt를 쓴다면 dbt/tests 폴더의 파일만 옮겨도 됩니다. 이때는 알림과 기록 대신 dbt가 결과를 보여 줍니다.\n`;

export default function Files({ doc, plan, onDoc, start }) {
  const files = useMemo(() => toQualityFiles(plan, start), [plan, start]), [name, setName] = useState('quality.py'), now = files.find(f => f.name === name) || files[0], n = plan.tables.reduce((s, t) => s + t.checks.length, 0);
  if (!n) return <p>켜 둔 검사가 없어요. 왼쪽에서 표를 켜고 “검사 고르기”에서 검사를 켜 주세요.</p>;
  return (
    <>
      <div className="mart-ask"><h2>표 {plan.tables.length}개, 검사 {n}개</h2>
        <label>언제 볼까요 <select value={plan.after} onChange={e => onDoc({ ...doc, after: e.target.value })}><option value="">날마다 정한 시각에</option>{plan.tables.map(t => <option key={t.table} value={t.table}>{t.table}이(가) 채워지면 바로</option>)}</select></label>
        {!plan.after && <label>시각 <input type="time" value={doc.at} onChange={e => e.target.value && onDoc({ ...doc, at: e.target.value.slice(0, 5) })} /></label>}
        <button className="ed-main" onClick={() => save([...files, { name: 'README.md', text: NOTE(plan) }])}>파일로 받기</button></div>
      <p>{plan.after ? <>“파이프라인 그리기”로 만든 작업이 {plan.after} 표를 채웠다고 알리면 바로 봐요.</> : '데이터를 채우는 작업이 끝난 뒤의 시각이어야 해요. 먼저 돌면 날마다 “안 들어왔다”고 울려요.'} 알림 주소는 <code>ALERT_WEBHOOK</code> 환경 변수에만 넣고 코드에는 적지 마세요.</p>
      <label className="dq-pick">파일 <select value={now.name} onChange={e => setName(e.target.value)}>{files.map(f => <option key={f.name}>{f.name}</option>)}</select></label>
      <Code language={now.name.endsWith('.py') ? 'python' : 'sql'}>{now.text}</Code>
    </>
  );
}
