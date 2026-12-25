import { useEffect, useRef, useState } from 'react';
import SyntaxHighlighter from 'react-syntax-highlighter';
import { github } from 'react-syntax-highlighter/dist/esm/styles/hljs';

const WHAT = ['하는 일', 'Airflow 예약', '저장할 표', 'dbt'];

/** 그림에서 나온 코드 (읽기만). 고른 상자의 줄을 밝힌다 */
export default function CodePane({ code, dbt, picked }) {
  const [tab, setTab] = useState(0), box = useRef(null), files = [...code.files, { name: 'dbt/models (SQL로 하는 방법)', text: dbt.main }], on = tab === 0 ? code.lines[picked] : undefined, first = on?.[0];
  useEffect(() => { if (first) box.current?.querySelector(`[data-line="${first}"]`)?.scrollIntoView({ block: 'center' }); }, [first]);
  return (
    <section className="ed-left" aria-label="코드">
      <div className="pp-files" role="tablist">{files.map((f, i) => <button key={WHAT[i]} type="button" role="tab" aria-selected={tab === i} title={f.name} onClick={() => setTab(i)}>{WHAT[i]}</button>)}</div>
      <p className="pp-file">{files[tab].name}</p>
      <div className="pp-code" ref={box}>
        <SyntaxHighlighter language={tab >= 2 ? 'sql' : 'python'} style={github} wrapLines showLineNumbers customStyle={{ margin: 0, padding: '8px 0', background: 'transparent', overflow: 'visible' }} lineNumberStyle={{ color: '#8b93a5', minWidth: '3em' }}
          lineProps={n => ({ 'data-line': n, className: on && n >= on[0] && n <= on[1] ? 'on' : '' })}>{files[tab].text}</SyntaxHighlighter>
      </div>
      {code.left > 0 && <p className="ed-bar bad" role="status">덜 된 상자 {code.left}개는 아직 코드에 없어요.</p>}
    </section>
  );
}
