import { useMemo, useState } from 'react';
import { refuse } from '../../utils/gymGrade';
import { withDay } from '../../utils/quality';
import { OWN_SQL, against, badOwn, bothOf, columnsOf, sourcesOf } from '../../utils/qualityPlan';
import useRun from '../../hooks/useRun';
import Code from './Code';
import Failed from './Failed';

/** 직접 만드는 검사. 실험실에서 돌아가는 것만 넣을 수 있다 */
function Own({ ddl, table, date, setup, day, ask, onAdd }) {
  const [title, setTitle] = useState(''), [sql, setSql] = useState(() => OWN_SQL(ddl, table, date)), [other, setOther] = useState(''), [said, setSaid] = useState(null), [busy, setBusy] = useState(false), [far, setFar] = useState(['', '']), [cols, setCols] = useState([]), columns = useMemo(() => columnsOf(ddl, table), [ddl, table]), others = useMemo(() => sourcesOf(ddl, table), [ddl, table]);
  const add = async () => {
    const no = !title.trim() ? '이름을 적어 주세요.' : refuse(sql) || (/^\s*(?:--[^\n]*\n\s*)*(?:SELECT|WITH)\b/i.test(sql) ? '' : 'SELECT나 WITH로 시작해야 해요. 검사는 자료를 읽기만 해요.') || (/;\s*\S/.test(sql) ? 'SQL은 하나만 적어 주세요.' : '');
    if (no) { setSaid({ no }); return; }
    setBusy(true);
    const clean = sql.replace(/;\s*$/, ''), r = await ask('many', { steps: [...setup, { ask: withDay(clean, day) }] }), bad = r.error ? `${r.error.say} ${r.error.raw}` : badOwn(r.results[0]);
    setBusy(false);
    if (bad) { setSaid({ no: bad }); return; }
    onAdd({ id: `own:${Date.now().toString(36)}`, title: title.trim(), sql: clean, with: '', stop: false }); setTitle(''); setSaid({ yes: `넣었어요. 멀쩡한 날에는 이렇게 말해요: ${r.results[0].rows[0][2]}` });
  };
  return (
    <details className="dq-own"><summary>검사 더 만들기</summary>
      <fieldset className="dq-cols"><legend>묶어서 겹치면 안 되는 칸</legend>{columns.map(c => <label key={c}><input type="checkbox" checked={cols.includes(c)} onChange={e => setCols(e.target.checked ? [...cols, c] : cols.filter(x => x !== c))} /> {c}</label>)}<button disabled={!cols.length} onClick={() => { onAdd(bothOf(ddl, table, date, cols)); setCols([]); setSaid({ yes: '넣었어요. 예시 데이터는 우연히 겹칠 수 있으니, 진짜 데이터로 며칠 지켜보세요.' }); }}>넣기</button></fieldset>
      {others.length > 0 && <div className="dq-row"><label>원본 표와 줄 수 견주기 <select value={other} onChange={e => setOther(e.target.value)}><option value="">원본 표 고르기</option>{others.map(o => <option key={o.table}>{o.table}</option>)}</select></label><button disabled={!other} onClick={() => { onAdd(against(ddl, table, date, other)); setOther(''); setSaid({ yes: '넣었어요. 두 표가 같은 데이터베이스에 있어야 해요.' }); }}>넣기</button></div>}
      <div className="dq-row"><label>ERD에 없는 원본 표 <input value={far[0]} maxLength={63} placeholder="표 이름" onChange={e => setFar([e.target.value.trim(), far[1]])} /></label><label>날짜 칸 <input value={far[1]} maxLength={63} placeholder="created_at" onChange={e => setFar([far[0], e.target.value.trim()])} /></label><button disabled={!far[0] || !far[1]} onClick={() => { const c = far[0] === table ? null : against(ddl, table, date, far.join('|')); if (!c) { setSaid({ no: '표와 칸의 이름만 적어 주세요. 지금 보는 표와는 달라야 해요.' }); return; } onAdd(c); setFar(['', '']); setSaid({ yes: '넣었어요. 두 표가 같은 데이터베이스에 있어야 해요.' }); }}>넣기</button></div>
      <div className="dq-row"><label>SQL로 만들기 <input value={title} maxLength={100} placeholder="이름 (예: 할인이 정가보다 크지 않나)" onChange={e => setTitle(e.target.value)} /></label></div>
      <textarea aria-label="검사 SQL" value={sql} maxLength={20000} spellCheck={false} rows={8} onChange={e => setSql(e.target.value)} />
      <div className="dq-row"><button disabled={busy || !setup} onClick={add}>돌려 보고 넣기</button>{said && <span role="status" className={said.no ? 'dq-no' : ''}>{said.no || said.yes}</span>}</div>
    </details>
  );
}

export default function Choose({ ddl, table, date, setup, lab, checks, day, ask, ready, onChange, onAdd, onDrop }) {
  const steps = useMemo(() => lab([], [day], checks), [lab, day, checks]), out = useRun(steps, ask, ready), [open, setOpen] = useState('');
  return (
    <>
      <p>이 표에 필요한 검사예요. 오른쪽 말은 예시 데이터(하루 120줄쯤, 57일)로 돌려 본 결과예요. 표가 처음이라면 이대로 두세요.</p>
      {out?.error && <Failed out={out} checks={checks} />}
      <ul className="dq-checks">{checks.map((c, i) => <li key={c.id} className={c.on ? '' : 'off'}>
        <label><input type="checkbox" checked={c.on} onChange={e => onChange(c, { on: e.target.checked })} /> <b>{c.title}</b></label>
        <span className="dq-said">{out?.results?.[i]?.rows[0]?.[2] || (out ? '' : '돌려 보는 중…')}</span>
        <select aria-label={`${c.title}: 틀리면`} value={c.stop ? 'stop' : 'tell'} disabled={!c.on} onChange={e => onChange(c, { stop: e.target.value === 'stop' })}><option value="stop">틀리면 멈춤</option><option value="tell">알리기만</option></select>
        <p>{c.why}</p>
        <div className="dq-row">{c.band && <select aria-label={`${c.title}: 민감도`} disabled={!c.on} value={c.band} onChange={e => onChange(c, { band: e.target.value })}><option value="narrow">조금만 달라도</option><option value="normal">보통</option><option value="wide">많이 다를 때만</option></select>}<button aria-expanded={open === c.id} onClick={() => setOpen(open === c.id ? '' : c.id)}>{open === c.id ? 'SQL 접기' : 'SQL 보기'}</button>{c.own && <button className="ed-del" onClick={() => onDrop(c)}>지우기</button>}</div>
        {open === c.id && <Code>{c.sql}</Code>}
      </li>)}</ul>
      <Own key={`${table} ${date}`} ddl={ddl} table={table} date={date} setup={setup} day={day} ask={ask} onAdd={onAdd} />
    </>
  );
}
