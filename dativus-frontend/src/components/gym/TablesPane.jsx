import { useState } from 'react';
import ResultTable from './ResultTable';

/** 어떤 표와 칸이 있나. “줄 보기”를 누르면 앞 다섯 줄 */
export default function TablesPane({ doc, ask, ready }) {
  const [open, setOpen] = useState(null);
  const look = async (t) => {
    if (open?.name === t.name) { setOpen(null); return; }
    const r = await ask('run', { sql: `SELECT * FROM ${t.tok.text} LIMIT 5` });
    setOpen({ name: t.name, ...r });
  };
  return (
    <div className="gym-tables">
      <h2>쓸 수 있는 표</h2>
      {doc.tables.map(t => (
        <section key={t.name}>
          <header><h3>{t.name}</h3>{t.note && <span>{t.note}</span>}<button disabled={!ready} aria-expanded={open?.name === t.name} aria-label={`${t.name} 줄 보기`} onClick={() => look(t)}>{open?.name === t.name ? '접기' : '줄 보기'}</button></header>
          <ul>{t.columns.map(({ col }) => (
            <li key={col.name}><b>{col.name}</b><span>{doc.sql.slice(col.typeS, col.typeE)}{col.pk ? ' · 기본 키' : ''}{col.fk ? ` → ${col.fk}` : ''}{!col.notnull && !col.pk ? ' · 빌 수 있음' : ''}</span>{col.note && <small>{col.note}</small>}</li>
          ))}</ul>
          {open?.name === t.name && (open.error ? <p>{open.error.say}</p> : <ResultTable cols={open.result.cols} rows={open.result.rows} />)}
        </section>
      ))}
    </div>
  );
}
