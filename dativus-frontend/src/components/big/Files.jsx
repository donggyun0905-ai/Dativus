import { useEffect, useState } from 'react';
import { getErd, listErds } from '../../api/erdDocs';
import { ICEBERG } from '../../utils/lakeSim';
import { clickOwn, clickTables, toClickFiles, toSparkFiles } from '../../utils/bigCode';
import { cannot, forGym } from '../../utils/gymErd';
import { zip } from '../../utils/zip';
import Code from '../quality/Code';

const save = (name, files) => { const url = URL.createObjectURL(new Blob([zip(files)], { type: 'application/zip' })), a = document.createElement('a'); a.href = url; a.download = `${name}.zip`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); };
/** 내 ERD의 표를 ClickHouse로 */
function Own({ first }) {
  const [erds, setErds] = useState([]), [id, setId] = useState(first), [got, setGot] = useState(null), [table, setTable] = useState(''), [changes, setChanges] = useState(true);
  useEffect(() => { listErds().then(setErds).catch(() => {}); }, []);
  useEffect(() => { if (!id) return undefined; let on = true; getErd(id).then(d => { if (!on) return; const stop = cannot(d.sql), ddl = stop ? '' : forGym(d.sql).ddl; setGot({ id, stop, ddl, tables: stop ? [] : clickTables(ddl) }); }, e => on && setGot({ id, stop: e.message, tables: [] })); return () => { on = false; }; }, [id]);
  const now = id && got?.id === id ? got : null, name = now?.tables.find(t => t.table === table)?.table || now?.tables[0]?.table || '', own = name ? clickOwn(now.ddl, name, changes) : null;
  return (
    <>
      <div className="mart-ask"><label>ERD <select value={id} onChange={e => { setId(e.target.value); setTable(''); }}><option value="">고르세요</option>{erds.map(d => <option key={d.id} value={d.id}>{d.title}</option>)}</select></label>
        {own && <><label>표 <select value={name} onChange={e => setTable(e.target.value)}>{now.tables.map(t => <option key={t.table} value={t.table}>{t.says === t.table ? t.table : `${t.says} (${t.table})`}</option>)}</select></label><label>쌓인 줄이 <select value={changes ? 'y' : 'n'} onChange={e => setChanges(e.target.value === 'y')}><option value="y">나중에 바뀜 (상태, 취소)</option><option value="n">바뀌지 않음 (기록)</option></select></label></>}</div>
      {!id && <p>PostgreSQL에 있는 표를 ClickHouse로 옮길 때의 표 모양, 저장 순서, 하루치 옮기는 SQL을 만들어 드려요.</p>}
      {id && !now && <p>ERD를 여는 중…</p>}{now?.stop && <p role="alert" className="dq-no">{now.stop}</p>}{now && !now.stop && !name && <p role="alert" className="dq-no">기본 키 한 칸과 날짜 칸이 있는 표가 없어요.</p>}
      {own && <Code>{own.sql}</Code>}
    </>
  );
}
export default function Files({ click, job, erd = '' }) {
  const [what, setWhat] = useState(erd ? 'own' : 'click'), [name, setName] = useState(''), files = what === 'click' ? toClickFiles(click) : what === 'spark' ? toSparkFiles(job) : [], now = files.find(f => f.name === name) || files[0];
  return (
    <>
      <div className="mart-picks" role="tablist">{[['click', 'ClickHouse 연습'], ['spark', 'Spark 일'], ['lake', 'Iceberg 표'], ['own', '내 ERD의 표 옮기기']].map(([k, t]) => <button key={k} role="tab" aria-selected={what === k} onClick={() => { setWhat(k); setName(''); }}>{t}</button>)}</div>
      {what === 'own' ? <Own first={erd} /> : what === 'lake' ? <><p>Spark 4에서 그대로 돌려 본 SQL이에요. 맨 위에 적힌 대로 시작하면 돼요.</p><Code>{ICEBERG}</Code></> : <>
        <div className="mart-ask"><label>파일 <select value={now.name} onChange={e => setName(e.target.value)}>{files.map(f => <option key={f.name}>{f.name}</option>)}</select></label><button className="ed-main" onClick={() => save(what === 'click' ? 'clickhouse_order' : 'spark_job', files)}>파일로 받기</button></div>
        <p>{what === 'click' ? '고른 순서 그대로 진짜 ClickHouse에 100만 줄을 넣고, 질문마다 몇 묶음을 읽는지 보여 줘요.' : '고른 방법 그대로 진짜 Spark에서 도는 일이에요. 지어낸 주문 200만 줄로 돌려요.'} Docker가 있는 컴퓨터에서 README대로 돌리세요.</p>
        <Code language={now.name.endsWith('.py') ? 'python' : now.name.endsWith('.sql') ? 'sql' : 'yaml'}>{now.text}</Code></>}
    </>
  );
}
