import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { getErd, listErds } from '../api/erdDocs';
import { keepTry, listTries, reviewSql } from '../api/sqlGym';
import SqlPane from '../components/erd/SqlPane';
import ResultTable from '../components/gym/ResultTable';
import TablesPane from '../components/gym/TablesPane';
import useGymDb from '../hooks/useGymDb';
import { DDL } from '../utils/gymData';
import { cannot, erdProblems, forGym, readForGym } from '../utils/gymErd';
import { LEVELS, PROBLEMS } from '../utils/gymProblems';
import './erdEditor.css';
import './sqlGym.css';

const FREE = { id: 'free', title: '자유롭게 써 보기' };
const draftKey = (id) => `sql-gym:${id}`;
const draft = { get: (id) => { try { return localStorage.getItem(draftKey(id)); } catch { return null; } }, set: (id, v) => { try { localStorage.setItem(draftKey(id), v); } catch { /* 저장 못 해도 쓰는 데는 문제없다 */ } } };

export default function SqlGymPage() {
  const navigate = useNavigate();
  const [erds, setErds] = useState([]), [source, setSource] = useState({ id: '', ddl: null }), [stop, setStop] = useState('');
  const [tries, setTries] = useState({}), [offline, setOffline] = useState(false), [now, setNow] = useState(PROBLEMS[0].id);
  const [texts, setTexts] = useState({}), [out, setOut] = useState(null), [busy, setBusy] = useState(false), [hints, setHints] = useState(0), [answer, setAnswer] = useState('');
  const peeked = useRef(new Set()), turn = useRef(0);
  const db = useGymDb(source.ddl), ready = db.phase === 'ready' && !busy;
  useEffect(() => {
    listErds().then(setErds).catch(() => {});
    listTries().then(list => setTries(Object.fromEntries(list.map(t => [t.id, t])))).catch(() => setOffline(true));
  }, []);

  const ddl = source.ddl ?? DDL, doc = useMemo(() => readForGym(ddl), [ddl]);
  const problems = useMemo(() => (source.id ? erdProblems(ddl, db.missed).map(p => ({ ...p, id: `erd:${source.id}:${p.id}` })) : PROBLEMS), [source.id, ddl, db.missed]);
  const problem = now === 'free' ? FREE : problems.find(p => p.id === now) || problems[0] || FREE, free = problem === FREE;
  const slot = free ? `free:${source.id || 'shop'}` : problem.id, text = texts[slot] ?? draft.get(slot) ?? tries[slot]?.sql ?? '';
  const write = (v) => { setTexts(t => ({ ...t, [slot]: v })); draft.set(slot, v); };
  const clear = () => { turn.current++; setOut(null); setHints(0); setAnswer(''); setBusy(false); };
  const go = (id) => { clear(); setNow(id); };

  const pickSource = async (id) => {
    clear(); setStop('');
    if (!id) { setSource({ id: '', ddl: null }); setNow(PROBLEMS[0].id); return; }
    const mine = turn.current;
    try {
      const d = await getErd(id), no = cannot(d.sql);
      if (mine !== turn.current) return;
      if (no) { setStop(`${d.title}: ${no}`); return; }
      setNow(''); setSource({ id, ...forGym(d.sql) });
    } catch (e) { if (mine === turn.current) setStop(e.message); }
  };

  const act = async (type) => {
    if (!ready) return;
    const mine = ++turn.current;
    setBusy(true); setOut(null);
    const body = type === 'grade' ? { sql: text, problem: { answer: problem.answer, cols: problem.cols, ordered: problem.ordered } } : { sql: text };
    const got = await db.ask(type, body);
    if (mine !== turn.current) return;
    setBusy(false); setOut({ ...got, type });
    if (type === 'grade' && text.trim()) {
      const ok = !!got.verdict?.ok, was = tries[slot], peek = peeked.current.has(slot);
      setTries(t => ({ ...t, [slot]: { id: slot, sql: text, tries: (was?.tries || 0) + 1, solved: was?.solved || ok, peeked: was?.peeked || (peek && !was?.solved) } }));
      keepTry({ id: slot, sql: text, ok, peeked: peek }).then(() => setOffline(false)).catch(() => setOffline(true));
    }
    if (!got.error) reviewSql(text, ddl).then(items => { if (mine === turn.current) setOut(o => o && { ...o, notes: items }); }).catch(() => {});
  };
  const peek = () => { if (answer !== 'ask' && !tries[slot]?.solved) { setAnswer('ask'); return; } peeked.current.add(slot); setAnswer('open'); };

  const solved = problems.filter(p => tries[p.id]?.solved).length, done = !free && !!tries[slot]?.solved, at = problems.indexOf(problem), next = problems.slice(at + 1).find(p => !tries[p.id]?.solved) || problems.find(p => !tries[p.id]?.solved && p !== problem);
  const mark = (p) => { const t = tries[p.id]; return !t ? ['', '아직 안 풀어 봄'] : !t.solved ? ['·', '풀고 있음'] : t.peeked ? ['◐', '정답을 보고 풂'] : ['✓', '풂']; };
  return (
    <div className="ed-page gym">
      <header className="ed-top">
        <h1>SQL 연습장</h1>
        <label>자료 <select value={source.id} onChange={e => pickSource(e.target.value)}><option value="">연습용 가게</option>{erds.map(d => <option key={d.id} value={d.id}>내 ERD: {d.title}</option>)}</select></label>
        <span>{problems.length}문제 가운데 {solved}개 풂</span>
        <span className={`ed-status ${offline ? 'offline' : ''}`}>{offline && '기록을 저장하지 못했어요. 연습은 계속할 수 있어요.'}<button onClick={() => navigate('/chat')}>채팅방으로</button></span>
      </header>
      {stop && <p className="ed-bar bad" role="alert">{stop}</p>}
      {db.phase === 'broken' && <p className="ed-bar bad" role="alert">연습장을 열지 못했어요. 인터넷이 끊겼거나 오래된 브라우저일 수 있어요. <button onClick={db.again}>다시 열기</button></p>}
      {source.from && <p className="gym-moved" role="status">{source.from}로 적은 ERD라서 PostgreSQL 모양으로 옮겨 열었어요. 표·칸·키는 같고, 문법은 PostgreSQL로 적어 주세요.</p>}
      {db.loose.length > 0 && <p className="gym-moved" role="status">조건을 다 옮기지 못한 표: {db.loose.join(', ')}. 연습은 할 수 있어요.</p>}
      {db.missed.length > 0 && <p className="ed-bar bad" role="status">예시를 만들지 못한 표가 있어요: {db.missed.map(m => m.table).join(', ')}<small>{db.missed[0].why}</small></p>}
      <div className="gym-body">
        <nav className="gym-list" aria-label="문제">
          <button aria-current={free ? 'true' : undefined} onClick={() => go('free')}><i /><span>{FREE.title}</span></button>
          {LEVELS.map((name, level) => { const list = problems.filter(p => p.level === level); return list.length > 0 && (
            <section key={name}><h2>{name}</h2>{list.map(p => { const [m, say] = mark(p); return <button key={p.id} aria-current={p === problem ? 'true' : undefined} onClick={() => go(p.id)}><i title={say} aria-label={say} role="img" className={tries[p.id]?.solved ? 'done' : ''}>{m}</i><span>{p.title}</span></button>; })}</section>); })}
        </nav>
        <main className="gym-main">
          <section className="gym-ask">
            <h2>{problem.title}</h2>
            {free ? <p>아무 SQL이나 돌려 보세요. 지우거나 고쳐도 끝나면 처음 자료로 돌아가요.</p> : <><p>{problem.ask}</p><p className="gym-cols">뽑을 칸 {problem.cols.map((c, i) => <b key={i}>{c}</b>)}<small>칸 이름은 달라도 돼요</small></p></>}
          </section>
          <div className="gym-write"><SqlPane key={slot} value={text} dialect="postgres" onChange={write} onRun={() => act('run')} hint="여기에 SQL을 적으세요" /></div>
          <div className="gym-do">
            <button className={free ? 'ed-main' : ''} disabled={!ready} onClick={() => act('run')}>돌리기 <kbd>Ctrl+Enter</kbd></button>
            {!free && <button className="ed-main" disabled={!ready} onClick={() => act('grade')}>채점하기</button>}
            {!free && <span><button disabled={hints >= problem.hints.length} onClick={() => setHints(hints + 1)}>힌트 {hints}/{problem.hints.length}</button><button disabled={answer === 'open'} onClick={peek}>{answer === 'ask' ? '한 번 더 누르면 정답이 보여요' : '정답 보기'}</button></span>}
          </div>
          <div className="gym-out" aria-live="polite">
            {db.phase === 'opening' && <p>연습장을 여는 중이에요. 처음 한 번은 6MB쯤 받아서 조금 걸려요.</p>}
            {busy && <p>돌리는 중…</p>}
            {hints > 0 && !free && <ol className="gym-hints">{problem.hints.slice(0, hints).map(h => <li key={h}>{h}</li>)}</ol>}
            {out?.verdict && (out.verdict.ok
              ? <div className="gym-verdict ok"><b>맞았어요</b><p>숨겨 둔 다른 자료로도 돌려 봤는데 답이 같아요.</p>{next && <button className="ed-main" onClick={() => go(next.id)}>다음 문제: {next.title}</button>}</div>
              : <div className="gym-verdict no"><b>아직이에요</b><p>{out.verdict.why}</p></div>)}
            {out?.error && <div className="gym-verdict no"><b>{out.error.line ? `${out.error.line}번째 줄에서 멈췄어요` : '돌리지 못했어요'}</b><p>{out.error.say}</p>{out.error.raw && <pre>{out.error.raw}{out.error.hint && `\nHINT: ${out.error.hint}`}</pre>}</div>}
            {out?.notes?.length > 0 && <div className="gym-notes"><h3>{out.verdict?.ok ? '맞았지만 알아 두면 좋은 점' : '살펴볼 곳'}</h3><ul>{out.notes.map((f, i) => <li key={i}><b>{f.what}</b><br />{f.when}</li>)}</ul></div>}
            {!free && (answer === 'open' || (done && out?.verdict?.ok)) && <div className="gym-why"><h3>{answer === 'open' ? '정답 하나' : '이렇게도 써요'}</h3><pre>{problem.answer}</pre><p>{problem.why}</p></div>}
            {out?.result && <ResultTable {...out.result} />}
          </div>
        </main>
        <aside className="gym-side"><TablesPane key={source.id} doc={doc} ask={db.ask} ready={ready} /></aside>
      </div>
    </div>
  );
}
