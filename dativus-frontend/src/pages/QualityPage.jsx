import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { getPlan, savePlan } from '../api/dqPlan';
import { getErd, listErds } from '../api/erdDocs';
import { pipeFlow } from '../api/pipeDocs';
import { keepTry, listTries } from '../api/sqlGym';
import Choose from '../components/quality/Choose';
import Files from '../components/quality/Files';
import Lab from '../components/quality/Lab';
import Past from '../components/quality/Past';
import Where from '../components/quality/Where';
import useGymDb from '../hooks/useGymDb';
import { DDL } from '../utils/gymData';
import { cannot, forGym } from '../utils/gymErd';
import { tablesOf, withDay } from '../utils/quality';
import { incidentsFor, labSetup, labSteps } from '../utils/qualityLab';
import { EMPTY, checksOf, datesOf, hurtBy, labOthers, planOf, usedIn, withTable } from '../utils/qualityPlan';
import './erdEditor.css';
import './sqlGym.css';
import './mart.css';
import './quality.css';

const TABS = ['검사 고르기', '사고 실험실', '지난 기록', '원인 찾기', '코드 받기'];
const yesterday = () => new Date(Date.now() - 86400000).toLocaleDateString('sv');

/** 계획을 열고 고친다. 바꾸면 잠시 뒤 저장한다 */
function usePlan(source) {
  const [state, setState] = useState({}), [said, setSaid] = useState(''), wait = useRef(null);
  useEffect(() => {
    if (!source) return undefined;
    let on = true;
    getPlan(source).then(d => on && setState({ source, doc: { ...EMPTY, ...d } }), () => { if (on) { setState({ source, doc: EMPTY, lost: true }); setSaid('저장된 것을 열지 못했어요. 지금 바꾸는 것은 저장하지 않아요.'); } });
    return () => { on = false; };
  }, [source]);
  const flush = useCallback(() => { const w = wait.current; if (!w) return; clearTimeout(w.clock); wait.current = null; savePlan(w.source, w.doc).then(() => setSaid('저장했어요'), e => setSaid(`저장하지 못했어요. ${e.message}`)); }, []);
  useEffect(() => flush, [source, flush]);      // 다른 자료로 옮기거나 나갈 때 기다리던 것을 저장한다
  const change = (doc) => { setState({ ...state, doc }); if (state.lost) return; clearTimeout(wait.current?.clock); wait.current = { source, doc, clock: setTimeout(flush, 700) }; setSaid('저장하는 중…'); };
  return { doc: state.source === source ? state.doc : null, change, said, setSaid };
}

/** 표 하나의 화면 */
function Table({ ddl, table, doc, change, tab, db, tries, onKeep, day }) {
  const date = doc.tables[table]?.date || '', checks = useMemo(() => checksOf(ddl, doc, table), [ddl, doc, table]), all = useMemo(() => checksOf(ddl, EMPTY, table), [ddl, table]), incidents = useMemo(() => incidentsFor(ddl, table, date), [ddl, table, date]);
  const others = labOthers(ddl, table, checks).join('\n;\n'), setup = useMemo(() => { const s = labSetup(ddl, table, date); return s && [...s.slice(0, -1), ...(others ? others.split('\n;\n') : []), s.at(-1)].map(x => withDay(x, day)); }, [ddl, table, date, others, day]);
  const lab = useCallback((incident, days, list, hard) => setup && labSteps(setup, incident[0], list, days, day, hard), [setup, day]), own = doc.tables[table]?.own || [], put = (c) => change(withTable(doc, table, c));
  const onChange = (c, { on, stop, band }) => { const e = withTable(doc, table, {}).tables[table]; put({ ...(on === undefined ? {} : { on: { ...e.on, [c.id]: on } }), ...(band === undefined ? {} : { band: { ...e.band, [c.id]: band } }), ...(stop === undefined ? {} : { stop: { ...e.stop, [c.id]: stop } }) }); };
  const same = { lab, incidents, checks, day, ask: db.ask, ready: db.ready };
  return (
    <>
      {tab === 0 && <Choose {...same} ddl={ddl} table={table} date={date} setup={setup} onChange={onChange} onAdd={o => put({ own: [...own.filter(x => x.id !== o.id), o].slice(-30) })} onDrop={c => put({ own: own.filter(x => x.id !== c.id) })} />}
      {tab === 1 && <Lab {...same} all={all} tries={tries} onKeep={onKeep} />}
      {tab === 2 && <Past {...same} table={table} />}
      {tab === 3 && <Where {...same} ddl={ddl} table={table} date={date} sums={checks.filter(c => c.kind === 'sum').map(c => c.column)} />}
    </>
  );
}

export default function QualityPage() {
  const navigate = useNavigate(), [params, setParams] = useSearchParams(), id = params.get('erd') || '';
  const [erds, setErds] = useState([]), [got, setGot] = useState(null), [tab, setTab] = useState(0), [picked, setPicked] = useState(''), [tries, setTries] = useState({}), [day] = useState(yesterday);
  const [flow, setFlow] = useState([]);
  useEffect(() => { pipeFlow().then(setFlow).catch(() => {}); listErds().then(setErds).catch(() => {}); listTries().then(l => setTries(Object.fromEntries(l.map(t => [t.id, t])))).catch(() => {}); }, []);
  useEffect(() => { if (!id) return undefined; let on = true; getErd(id).then(d => on && setGot({ id, title: d.title, stop: cannot(d.sql), ...(cannot(d.sql) ? {} : forGym(d.sql)) }), e => on && setGot({ id, stop: e.message })); return () => { on = false; }; }, [id]);
  const src = id ? (got?.id === id ? got : null) : { id: '', title: '연습용 가게', ddl: DDL, from: '' }, ddl = src?.ddl, tables = useMemo(() => (ddl ? tablesOf(ddl) : []), [ddl]), table = (tables.find(t => t.table === picked) || tables[0])?.table || '';
  const plan = usePlan(id || 'shop'), { doc, change } = plan, gym = useGymDb(!src || src.stop ? undefined : id ? ddl : null), { ask } = gym, ready = gym.phase === 'ready', db = useMemo(() => ({ ask, ready }), [ask, ready]), code = useMemo(() => (ddl && doc ? planOf(ddl, doc) : null), [ddl, doc]);
  const lost = gym.missed.find(m => m.table.toLowerCase() === table.toLowerCase()), dates = useMemo(() => (table ? datesOf(ddl, table) : []), [ddl, table]);
  const hurt = useMemo(() => (table ? hurtBy(flow, table) : []), [flow, table]);
  const keep = (i, sql, ok) => { const key = `dq:${i.id}`; setTries(t => ({ ...t, [key]: { solved: t[key]?.solved || ok } })); keepTry({ id: key, sql, ok }).catch(() => plan.setSaid('맞힌 기록을 저장하지 못했어요.')); };
  return (
    <div className="ed-page gym mart dq">
      <header className="ed-top">
        <h1>데이터 지킴이</h1>
        <label>자료 <select value={id} onChange={e => { setPicked(''); setParams(e.target.value ? { erd: e.target.value } : {}); }}><option value="">연습용 가게</option>{erds.map(d => <option key={d.id} value={d.id}>내 ERD: {d.title}</option>)}</select></label>
        <span className={`ed-status ${/못했|않아/.test(plan.said) ? 'offline' : ''}`}><span role="status">{plan.said}</span><button onClick={() => navigate('/chat')}>채팅방으로</button></span>
      </header>
      {src?.stop && <p className="ed-bar bad" role="alert">{src.title ? `${src.title}: ` : ''}{src.stop}</p>}
      {src?.from && <p className="gym-moved" role="status">{src.from}로 적은 ERD라서 PostgreSQL 모양으로 옮겼어요. 받는 코드도 PostgreSQL에서 돌아요.</p>}
      {gym.phase === 'broken' && <p className="ed-bar bad" role="alert">돌려 보는 곳을 열지 못했어요. 검사와 코드는 볼 수 있어요. <button onClick={gym.again}>다시 열기</button></p>}
      {lost && <p className="ed-bar bad" role="status">{lost.table} 표의 예시를 만들지 못해서 실험실이 비어 보일 수 있어요: {lost.why}</p>}
      {src && !src.stop && !tables.length && <div className="mart-empty"><p><b>날짜 칸이 있는 표가 없어요.</b></p><p>하루하루를 견주려면 언제 생긴 기록인지 알아야 해요. ERD에서 created_at 같은 날짜 칸을 더한 뒤 다시 와 주세요.</p>{id && <button className="ed-main" onClick={() => navigate(`/erd/${id}`)}>ERD 열기</button>}</div>}
      {table && doc && <div className="gym-body">
        <nav className="gym-list" aria-label="지킬 표"><h2>지킬 표</h2><ul>{tables.map(t => { const use = usedIn(doc, t.table, tables); return <li key={t.table}><input type="checkbox" aria-label={`${t.table} 지키기`} checked={use} onChange={e => change(withTable(doc, t.table, { use: e.target.checked }))} /><button aria-current={t.table === table ? 'true' : undefined} onClick={() => setPicked(t.table)}><span><b>{t.says}</b><small>{t.says === t.table ? '' : `${t.table} · `}{doc.tables[t.table]?.date || t.date}</small></span></button></li>; })}</ul></nav>
        <main className="gym-main">
          <div className="mart-tabs" role="tablist">{TABS.map((t, i) => <button key={t} role="tab" aria-selected={tab === i} onClick={() => setTab(i)}>{t}</button>)}</div>
          <div className="gym-out">{tab === 4 ? <Files doc={doc} plan={code} onDoc={change} start={day} /> : <Table key={`${id}\n${table}`} ddl={ddl} table={table} doc={doc} change={change} tab={tab} db={db} tries={tries} onKeep={keep} day={day} />}</div>
        </main>
        <aside className="gym-side mart-why">
          <h2>왜 필요한가요</h2>
          <p><b>틀린 데이터는 오류를 내지 않아요.</b> 작업은 “성공”으로 끝나는데 숫자만 이상해요. 사람이 보고서를 보다가 알아채면 이미 며칠이 지난 뒤예요.</p>
          {dates.length > 1 && <><h2>하루를 나누는 날짜</h2><label><select aria-label="하루를 나누는 날짜" value={doc.tables[table]?.date || dates[0]} onChange={e => change(withTable(doc, table, { date: e.target.value === dates[0] ? '' : e.target.value }))}>{dates.map(d => <option key={d}>{d}</option>)}</select></label><p>기록이 생긴 날을 고르세요. 고친 날(updated_at)로 세면 지난 숫자가 자꾸 바뀌어요.</p></>}
          {hurt.length > 0 && <><h2>이 표가 틀리면 함께 틀리는 것</h2><ul className="dq-hurt">{hurt.map(x => <li key={x.id}><button onClick={() => navigate(`/pipes/${x.id}`)}>{x.title}</button>{x.saves.length > 0 && <span>{x.saves.join(', ')} 표를 채워요</span>}</li>)}</ul></>}
          <h2>평소를 어떻게 정하나요</h2>
          <p>지난 8주의 같은 요일끼리 견줘요. 일요일은 일요일과요. 주말에 원래 없거나 한 달에 한 번 채우는 표는 그 모양을 배워서 헛울리지 않아요. 원래 들쭉날쭉한 표는 그만큼 넓게 봐주고, 요즘 늘고 있으면 그것도 셈에 넣어요.</p>
          <h2>멈출까, 알리기만 할까</h2>
          <p>안 들어온 것과 겹친 것은 멈추는 편이 나아요. 틀린 숫자가 보고서까지 가지 않아요. 나머지는 알리기만 해요. 너무 자주 멈추면 다들 검사를 꺼 버려요.</p>
          <h2>울릴 만한 날을 미리 알 때</h2>
          <p>휴무나 큰 세일처럼 다를 줄 아는 날은 받은 코드에서 <code>--quiet</code>로 적어 두세요. 까닭도 함께 남아요. 자꾸 헛울리면 끄지 말고 “많이 다를 때만”으로 바꾸세요.</p>
          <h2>못 찾는 것</h2>
          <p>하루 수십 줄뿐인 표는 절반이 빠져도 우연과 가리기 어려워요. 처음부터 계속 틀린 것도 평소로 보여요. 그래서 원본과 견주는 검사가 따로 있어요.</p>
        </aside>
      </div>}
    </div>
  );
}
