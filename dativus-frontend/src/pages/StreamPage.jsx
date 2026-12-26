import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { keepTry, listTries } from '../api/sqlGym';
import Code from '../components/quality/Code';
import Flow from '../components/stream/Flow';
import Settings from '../components/stream/Settings';
import Size from '../components/stream/Size';
import { START, simulate } from '../utils/stream';
import { toStreamFiles } from '../utils/streamCode';
import { MISSIONS, reviewStream } from '../utils/streamReview';
import { zip } from '../utils/zip';
import './erdEditor.css';
import './sqlGym.css';
import './mart.css';
import './quality.css';
import './stream.css';

const TABS = ['흘려 보기', '문제 풀기', '크기 셈하기', '코드 받기'], KEY = 'dativus.stream';
const saved = () => { try { const s = JSON.parse(localStorage.getItem(KEY)); return Object.fromEntries(Object.entries(START).map(([k, v]) => [k, typeof s?.[k] === typeof v ? s[k] : v])); } catch { return START; } };
const BEGIN = Object.fromEntries(MISSIONS.map(m => [m.id, { ...START, ...m.start }])), seen = new WeakMap();
/** 같은 설정은 한 번만 돌린다 */
const look = (cfg) => { if (!seen.has(cfg)) seen.set(cfg, { r: simulate(cfg), tips: reviewStream(cfg) }); return seen.get(cfg); };
const save = (files) => { const url = URL.createObjectURL(new Blob([zip(files)], { type: 'application/zip' })), a = document.createElement('a'); a.href = url; a.download = 'orders_stream.zip'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); };

function Tips({ list, lock, onFix }) {
  if (!list.length) return <p>짚을 것이 없어요. 어떤 사고를 내도 매출과 상태가 맞는지 “사고”를 바꿔 가며 보세요.</p>;
  return <ul className="st-tips">{list.map(t => <li key={t.what}><i>{t.level}</i><b>{t.what}</b><p>{t.why}</p>{t.fix && !Object.keys(t.fix).some(k => lock.includes(k)) && <button onClick={() => onFix(t.fix)}>{t.doing}</button>}</li>)}</ul>;
}
function Files({ cfg }) {
  const files = useMemo(() => toStreamFiles(cfg), [cfg]), [name, setName] = useState('consumer.py'), now = files.find(f => f.name === name) || files[0];
  return (
    <>
      <div className="mart-ask"><h2>지금 설정 그대로 도는 코드</h2><button className="ed-main" onClick={() => save(files)}>파일로 받기</button><label>파일 <select value={now.name} onChange={e => setName(e.target.value)}>{files.map(f => <option key={f.name}>{f.name}</option>)}</select></label></div>
      <p>Docker가 있는 컴퓨터에서 Kafka 한 대와 PostgreSQL, 주문을 보내는 프로그램과 받는 프로그램이 함께 떠요. 돌리는 법과 망가뜨려 보는 법은 README에 있어요.</p>
      <Code language={now.name.endsWith('.py') ? 'python' : now.name.endsWith('.sql') ? 'sql' : 'yaml'}>{now.text}</Code>
    </>
  );
}

export default function StreamPage() {
  const navigate = useNavigate(), [own, setOwn] = useState(saved), [tab, setTab] = useState(0), [mission, setMission] = useState(MISSIONS[0].id), [work, setWork] = useState({}), [tries, setTries] = useState({}), [graded, setGraded] = useState(null), [said, setSaid] = useState(''), [hint, setHint] = useState('');
  useEffect(() => { listTries().then(l => setTries(Object.fromEntries(l.map(t => [t.id, t])))).catch(() => setSaid('푼 기록을 열지 못했어요. 문제는 풀 수 있어요.')); }, []);
  const m = MISSIONS.find(x => x.id === mission), at = tab === 1, cfg = at ? work[m.id] || BEGIN[m.id] : own, lock = at ? m.lock : [], { r, tips } = look(cfg);
  const change = (patch) => { const next = { ...cfg, ...patch }; if (at) { setWork({ ...work, [m.id]: next }); setGraded(null); return; } setOwn(next); try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* 저장 못 해도 쓸 수 있다 */ } };
  const solved = (id) => tries[`stream:${id}`]?.solved, next = MISSIONS.slice(MISSIONS.indexOf(m) + 1).find(x => !solved(x.id)) || MISSIONS.find(x => x !== m && !solved(x.id));
  const grade = () => { const ok = !!m.goal(r), id = `stream:${m.id}`; setGraded({ ok, cfg }); setTries(t => ({ ...t, [id]: { solved: t[id]?.solved || ok } })); keepTry({ id, sql: JSON.stringify(cfg), ok }).then(() => setSaid(''), () => setSaid('기록을 저장하지 못했어요. 계속 풀 수 있어요.')); };
  const result = graded?.cfg === cfg ? graded : null;
  return (
    <div className="ed-page gym mart st">
      <header className="ed-top"><h1>실시간 연습장</h1>{!at && <button onClick={() => change(START)}>처음 설정으로</button>}<span className={`ed-status ${said ? 'offline' : ''}`}>{said}<button onClick={() => navigate('/chat')}>채팅방으로</button></span></header>
      <div className="gym-body">
        <nav className="gym-list" aria-label="설정"><Settings cfg={cfg} lock={lock} onChange={change} /></nav>
        <main className="gym-main">
          <div className="mart-tabs" role="tablist">{TABS.map((t, i) => <button key={t} role="tab" aria-selected={tab === i} onClick={() => setTab(i)}>{t}</button>)}</div>
          <div className="gym-out">
            {at && <section className="st-mission"><div className="mart-ask"><label>문제 <select value={m.id} onChange={e => { setMission(e.target.value); setHint(''); }}>{MISSIONS.map((x, i) => <option key={x.id} value={x.id}>{solved(x.id) ? '✓ ' : ''}{i + 1}. {x.title}</option>)}</select></label><span>{MISSIONS.length}개 가운데 {MISSIONS.filter(x => solved(x.id)).length}개 풀었음</span></div>
              <h2>{m.title}</h2><p>{m.ask}</p><p>왼쪽 설정을 바꿔서 풀어요. 흐리게 보이는 것은 바꿀 수 없어요.</p>
              <div className="dq-row"><button className="ed-main" onClick={grade}>채점받기</button><button onClick={() => { const w = { ...work }; delete w[m.id]; setWork(w); setGraded(null); }}>처음부터</button>{hint !== m.id && <button onClick={() => setHint(m.id)}>귀띔</button>}</div>
              {hint === m.id && <p className="gym-hints">{m.hint}</p>}
              {result && <div className={`gym-verdict ${result.ok ? 'ok' : 'no'}`} role="status"><b>{result.ok ? '풀었어요' : '아직이에요'}</b><p>{result.ok ? m.why : '아래 결과에서 ! 표시를 보세요.'}</p>{result.ok && next && <button className="ed-main" onClick={() => { setMission(next.id); setHint(''); }}>다음 문제: {next.title}</button>}</div>}</section>}
            {tab < 2 && <Flow key={at ? m.id : 'own'} r={r} />}
            {tab === 2 && <Size />}
            {tab === 3 && <Files cfg={cfg} />}
          </div>
        </main>
        <aside className="gym-side mart-why">
          {(!at || m.id === 'all') && <><h2>이렇게 하면 생기는 일</h2><Tips list={tips} lock={lock} onFix={change} /></>}
          <h2>이름부터 쉽게</h2>
          <p><b>파티션</b>은 줄이에요. 한 줄 안에서만 순서가 지켜져요. <b>키</b>는 어느 줄에 설지 정하는 이름표예요.</p>
          <p><b>컨슈머</b>는 줄에서 하나씩 꺼내 처리하는 사람이에요. 한 줄은 한 사람만 맡아요.</p>
          <p><b>커밋</b>은 “여기까지 했다”는 책갈피예요. 죽었다 켜지면 책갈피부터 다시 읽어요.</p>
          <h2>흉내와 진짜</h2>
          <p>이 화면은 브라우저 안에서 흉내 낸 것이에요. 파티션 고르기, 순서, 커밋, 다시 읽기는 진짜 Kafka의 규칙을 그대로 따르고, 네트워크가 느린 것과 여러 대의 브로커는 단순하게 했어요.</p>
        </aside>
      </div>
    </div>
  );
}
