import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import SyntaxHighlighter from 'react-syntax-highlighter';
import { github } from 'react-syntax-highlighter/dist/esm/styles/hljs';
import { createErd, getErd, listErds, reviewErd } from '../api/erdDocs';
import { keepTry, listTries } from '../api/sqlGym';
import { toModel } from '../utils/ddlEdit';
import { readDdl } from '../utils/ddlRead';
import { DRAWS, PARTS, QUIZ, gradeDraw, orderOf } from '../utils/martQuiz';
import './erdEditor.css';
import './sqlGym.css';
import './mart.css';

const START = (t) => `-- ${t.title}: 답할 수 있어야 하는 것\n${t.ask.map(a => `--   ${a}`).join('\n')}\n-- 가운데 기록 표는 fact_, 둘레의 설명 표는 dim_으로 이름을 시작하세요\n\nCREATE TABLE dim_date (  -- 날짜\n  date_key INT PRIMARY KEY,\n  full_date DATE\n);\n`;

function Choice({ q, was, onPick, next }) {
  const [picked, setPicked] = useState(null), done = picked !== null, ok = picked === q.pick;
  return (
    <>
      <section className="gym-ask"><h2>{q.title}</h2><p>{q.ask}</p></section>
      <div className="gym-out">
        <ol className="quiz-options">{orderOf(q).map((i, k) => <li key={i}><button disabled={done} className={done && i === q.pick ? 'right' : i === picked ? 'wrong' : ''} onClick={() => { setPicked(i); onPick(q, i); }}><i>{k + 1}</i><span>{q.options[i]}</span></button></li>)}</ol>
        {done && <div className={`gym-verdict ${ok ? 'ok' : 'no'}`} role="status"><b>{ok ? '맞았어요' : '아쉬워요'}</b>{!ok && q.wrong?.[picked] && <p>{q.wrong[picked]}</p>}<p>{q.why}</p>{ok ? next : <button onClick={() => setPicked(null)}>다시 풀기</button>}</div>}
        {!done && was?.solved && <p>전에 맞힌 문제예요.</p>}
      </div>
    </>
  );
}

function Draw({ task, erds, onGrade }) {
  const navigate = useNavigate(), [id, setId] = useState(''), [out, setOut] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const start = async () => { setBusy(true); try { navigate(`/erd/${(await createErd({ title: `연습: ${task.title}`, sql: START(task) })).id}`); } catch (e) { setError(e.message); setBusy(false); } };
  const grade = async () => { setBusy(true); setError(''); try { const d = await getErd(id), g = gradeDraw(task, toModel(readDdl(d.sql)), (await reviewErd(d.sql)).items); setOut(g); onGrade(task, g.ok); } catch (e) { setError(e.message); } setBusy(false); };
  return (
    <>
      <section className="gym-ask"><h2>직접 그리기: {task.title}</h2><p>아래 서비스용 표를 보고, 이 질문들에 답할 수 있는 분석용 표를 ERD 화면에서 그려 보세요.</p><ul>{task.ask.map(a => <li key={a}>{a}</li>)}</ul></section>
      <div className="gym-out">
        <p><button className="ed-main" disabled={busy} onClick={start}>그리러 가기</button> 다 그렸으면 돌아와서 고르세요. <select aria-label="그린 ERD" value={id} onChange={e => { setId(e.target.value); setOut(null); }}><option value="">그린 ERD 고르기</option>{erds.map(d => <option key={d.id} value={d.id}>{d.title}</option>)}</select> <button disabled={!id || busy} onClick={grade}>채점받기</button></p>
        {error && <p role="alert">{error}</p>}
        {out?.why && <div className="gym-verdict no"><b>아직 채점할 수 없어요</b><p>{out.why}</p></div>}
        {out?.needs.length > 0 && <div className={`gym-verdict ${out.ok ? 'ok' : 'no'}`} role="status"><b>{out.ok ? '이 설계로 모두 답할 수 있어요' : `${out.needs.length}가지 가운데 ${out.needs.filter(n => n.ok).length}가지를 볼 수 있어요`}</b><ul className="quiz-needs">{out.needs.map(n => <li key={n.say}><b>{n.ok ? '✓' : '✗'} {n.say}</b>{!n.ok && n.why}</li>)}</ul></div>}
        {out?.found.length > 0 && <div className="gym-notes"><h3>{out.ok ? '맞았지만 살펴볼 것' : '함께 고칠 것'}</h3><ul>{out.found.map(f => <li key={f.table + f.column + f.what}><b>{f.table}: {f.what}</b><br />{f.when}</li>)}</ul></div>}
        <h3>서비스용 표</h3><div className="mart-code"><SyntaxHighlighter language="sql" style={github} customStyle={{ margin: 0, padding: 12, background: '#f7f8fb' }}>{task.ddl}</SyntaxHighlighter></div>
      </div>
    </>
  );
}

export default function MartQuizPage() {
  const navigate = useNavigate(), [tries, setTries] = useState({}), [erds, setErds] = useState([]), [now, setNow] = useState(QUIZ[0].id), [offline, setOffline] = useState(false);
  useEffect(() => { listTries().then(l => setTries(Object.fromEntries(l.map(t => [t.id, t])))).catch(() => setOffline(true)); listErds().then(setErds).catch(() => {}); }, []);
  const key = (q) => `mart:${q.id}`, keep = (q, sql, ok) => { setTries(t => ({ ...t, [key(q)]: { ...t[key(q)], solved: t[key(q)]?.solved || ok } })); keepTry({ id: key(q), sql, ok }).then(() => setOffline(false)).catch(() => setOffline(true)); };
  const all = [...QUIZ, ...DRAWS], q = all.find(x => x.id === now), after = all.slice(all.indexOf(q) + 1).find(x => !tries[key(x)]?.solved), item = (x) => { const t = tries[key(x)]; return <button key={x.id} aria-current={x === q ? 'true' : undefined} onClick={() => setNow(x.id)}><i role="img" aria-label={t?.solved ? '맞힘' : t ? '풀고 있음' : '아직 안 풀어 봄'} className={t?.solved ? 'done' : ''}>{t?.solved ? '✓' : t ? '·' : ''}</i><span>{x.title}</span></button>; };
  return (
    <div className="ed-page gym mart quiz">
      <header className="ed-top"><h1>분석용 표 설계 문제</h1><span>{all.length}문제 가운데 {all.filter(x => tries[key(x)]?.solved).length}개 맞힘</span><span className={`ed-status ${offline ? 'offline' : ''}`}>{offline && '기록을 저장하지 못했어요. 계속 풀 수 있어요.'}<button onClick={() => navigate('/marts')}>분석용 표 만들기로</button></span></header>
      <div className="gym-body">
        <nav className="gym-list" aria-label="문제">{PARTS.map((p, i) => <section key={p}><h2>{p}</h2>{QUIZ.filter(x => x.part === i).map(item)}</section>)}<section><h2>직접 그리기</h2>{DRAWS.map(item)}</section></nav>
        <main className="gym-main">{QUIZ.includes(q) ? <Choice key={q.id} q={q} was={tries[key(q)]} onPick={(x, i) => keep(x, x.options[i], i === x.pick)} next={after && <button className="ed-main" onClick={() => setNow(after.id)}>다음 문제: {after.title}</button>} /> : <Draw key={q.id} task={q} erds={erds} onGrade={(t, ok) => keep(t, t.title, ok)} />}</main>
      </div>
    </div>
  );
}
