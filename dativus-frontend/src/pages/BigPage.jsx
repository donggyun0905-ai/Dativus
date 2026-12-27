import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { keepTry, listTries } from '../api/sqlGym';
import { ClickSettings, ClickView } from '../components/big/Click';
import Count from '../components/big/Count';
import Files from '../components/big/Files';
import { LakeSettings, LakeView } from '../components/big/Lake';
import { MergeSettings, MergeView } from '../components/big/Merge';
import { SparkSettings, SparkView } from '../components/big/Spark';
import useClick from '../hooks/useClick';
import { MISSIONS, reviewClick, reviewSpark, runMerge } from '../utils/bigReview';
import { CLICK } from '../utils/clickSim';
import { LAKE, reviewLake } from '../utils/lakeSim';
import { MERGE, reviewMerge } from '../utils/mergeSim';
import { JOB, runJob } from '../utils/sparkSim';
import './erdEditor.css';
import './sqlGym.css';
import './mart.css';
import './quality.css';
import './stream.css';
import './big.css';

const FIRST = { click: CLICK, merge: MERGE, lake: LAKE, spark: JOB }, KINDS = ['click', 'merge', 'lake', 'spark'], REVIEW = { click: reviewClick, merge: reviewMerge, lake: reviewLake, spark: reviewSpark }, SETTINGS = { click: ClickSettings, merge: MergeSettings, lake: LakeSettings, spark: SparkSettings };
const TABS = ['덜 읽기 (ClickHouse)', '넣고 합치기', '파일로 쌓기', '나눠 하기 (Spark)', '문제 풀기', '크기 셈하기', '코드 받기'];
const BEGIN = Object.fromEntries(MISSIONS.map(m => [m.id, { ...FIRST[m.kind], ...m.start }])), ran = new WeakMap();
const spark = (cfg) => { if (!ran.has(cfg)) ran.set(cfg, runJob(cfg)); return ran.get(cfg); };

function Tips({ list, lock, onFix }) {
  if (!list.length) return <p>짚을 것이 없어요.</p>;
  return <ul className="st-tips">{list.map(t => <li key={t.what}><i>{t.level}</i><b>{t.what}</b><p>{t.why}</p>{t.fix && !Object.keys(t.fix).some(k => lock.includes(k)) && <button onClick={() => onFix(t.fix)}>{t.doing}</button>}</li>)}</ul>;
}

export default function BigPage() {
  const navigate = useNavigate(), erd = useSearchParams()[0].get('erd') || '', [tab, setTab] = useState(erd ? 6 : 0), [mineOf, setMine] = useState(FIRST), [mission, setMission] = useState(MISSIONS[0].id), [work, setWork] = useState({}), [tries, setTries] = useState({}), [graded, setGraded] = useState(null), [hint, setHint] = useState(''), [said, setSaid] = useState('');
  useEffect(() => { listTries().then(l => setTries(Object.fromEntries(l.map(t => [t.id, t])))).catch(() => setSaid('푼 기록을 열지 못했어요. 문제는 풀 수 있어요.')); }, []);
  const m = MISSIONS.find(x => x.id === mission), at = tab === 4, kind = at ? m.kind : KINDS[tab] || '', mine = work[m.id] || BEGIN[m.id], cfg = at ? mine : mineOf[kind] || CLICK, lock = at ? m.lock : [];
  const far = kind === 'click' || kind === 'lake', seen = useClick(far ? cfg : CLICK, !far, kind === 'lake' ? 'lake' : 'click'), r = kind === 'spark' ? spark(cfg) : kind === 'merge' ? runMerge(cfg, m.acts || []) : seen.r, tips = kind ? REVIEW[kind](cfg) : [], Settings = SETTINGS[kind];
  const change = (patch) => { const next = { ...cfg, ...patch }; if (at) { setWork({ ...work, [m.id]: next }); setGraded(null); } else setMine({ ...mineOf, [kind]: next }); };
  const solved = (id) => tries[`big:${id}`]?.solved, next = MISSIONS.slice(MISSIONS.indexOf(m) + 1).find(x => !solved(x.id)) || MISSIONS.find(x => x !== m && !solved(x.id)), result = graded?.cfg === cfg ? graded : null;
  const grade = () => { const ok = !!m.goal(r), id = `big:${m.id}`; setGraded({ ok, cfg }); setTries(t => ({ ...t, [id]: { solved: t[id]?.solved || ok } })); keepTry({ id, sql: JSON.stringify(cfg), ok }).then(() => setSaid(''), () => setSaid('기록을 저장하지 못했어요. 계속 풀 수 있어요.')); };
  return (
    <div className="ed-page gym mart st bd">
      <header className="ed-top"><h1>큰 데이터 연습장</h1>{tab < 4 && <button onClick={() => setMine({ ...mineOf, [kind]: FIRST[kind] })}>처음 설정으로</button>}<span className={`ed-status ${said ? 'offline' : ''}`}>{said}<button onClick={() => navigate('/chat')}>채팅방으로</button></span></header>
      <div className="gym-body">
        <nav className="gym-list" aria-label="설정">{Settings ? <Settings cfg={cfg} lock={lock} onChange={change} /> : <p className="bd-dim">{tab === 6 ? '앞의 탭들에서 고른 설정으로 코드를 만들어요.' : '가운데에 숫자를 넣어 주세요.'}</p>}</nav>
        <main className="gym-main">
          <div className="mart-tabs" role="tablist">{TABS.map((t, i) => <button key={t} role="tab" aria-selected={tab === i} onClick={() => setTab(i)}>{t}</button>)}</div>
          <div className="gym-out">
            {at && <section className="st-mission"><div className="mart-ask"><label>문제 <select value={m.id} onChange={e => { setMission(e.target.value); setHint(''); }}>{[['click', 'ClickHouse'], ['merge', '넣고 합치기'], ['lake', '파일'], ['spark', 'Spark']].map(([k, t]) => <optgroup key={k} label={t}>{MISSIONS.filter(x => x.kind === k).map(x => <option key={x.id} value={x.id}>{solved(x.id) ? '✓ ' : ''}{MISSIONS.indexOf(x) + 1}. {x.title}</option>)}</optgroup>)}</select></label><span>{MISSIONS.length}개 가운데 {MISSIONS.filter(x => solved(x.id)).length}개 풀었음</span></div>
              <h2>{m.title}</h2><p>{m.ask}</p><p>왼쪽 설정을 바꿔서 풀어요. 흐리게 보이는 것은 바꿀 수 없어요.</p>
              <div className="dq-row"><button className="ed-main" disabled={far && (seen.busy || !r)} onClick={grade}>채점받기</button><button onClick={() => { const w = { ...work }; delete w[m.id]; setWork(w); setGraded(null); }}>처음부터</button>{hint !== m.id && <button onClick={() => setHint(m.id)}>귀띔</button>}</div>
              {hint === m.id && <p className="gym-hints">{m.hint}</p>}
              {result && <div className={`gym-verdict ${result.ok ? 'ok' : 'no'}`} role="status"><b>{result.ok ? '풀었어요' : '아직이에요'}</b><p>{result.ok ? m.why : '문제에 적힌 숫자와 아래 결과를 견줘 보세요.'}</p>{result.ok && next && <button className="ed-main" onClick={() => { setMission(next.id); setHint(''); }}>다음 문제: {next.title}</button>}</div>}</section>}
            {far && (seen.failed ? <p role="alert" className="dq-no">{seen.failed}</p> : r ? (kind === 'lake' ? <LakeView r={r} busy={seen.busy} /> : <ClickView r={r} busy={seen.busy} />) : <p>100만 줄을 만들어 정렬하는 중…</p>)}
            {kind === 'merge' && <MergeView key={at ? m.id : 'own'} cfg={cfg} fixed={at ? m.acts : null} />}
            {kind === 'spark' && <SparkView r={r} />}
            {tab === 5 && <Count />}
            {tab === 6 && <Files click={mineOf.click} job={mineOf.spark} erd={erd} />}
          </div>
        </main>
        <aside className="gym-side mart-why">
          {kind && !at && <><h2>이렇게 하면 생기는 일</h2><Tips list={tips} lock={lock} onFix={change} /></>}
          {(kind === 'click' || !kind) && <><h2>ClickHouse가 빠른 까닭</h2><p>칸마다 따로 담아서 필요한 칸만 읽고, 순서대로 놓여 있어서 필요 없는 묶음을 건너뛰어요. 그래서 <b>무엇을 묻는지 먼저 정하고</b> 저장 순서를 골라요.</p><p>일반 DB의 색인과 달리 줄마다 가리키지 않아요. 8,192줄마다 첫 줄만 적어 둬서, 한 줄만 찾아도 한 묶음은 읽어요.</p></>}
          {(kind === 'spark' || !kind) && <><h2>Spark가 일하는 법</h2><p>일을 <b>조각</b>으로 나눠 코어들이 하나씩 집어 가요. 같은 회원끼리 모아야 할 때는 모두가 서로 주고받는데, 이것을 <b>셔플</b>이라고 해요. 가장 비싼 일이에요.</p><p>마지막 조각이 끝나야 다음 단계로 가요. 그래서 평균이 아니라 <b>가장 큰 조각</b>이 시간을 정해요.</p></>}
          <h2>흉내와 진짜</h2><p>{kind === 'spark' ? '어느 줄이 어느 조각으로 가는지, 파일을 어떻게 묶는지, 자동 조절이 언제 쪼개는지는 진짜 Spark 4의 규칙이에요. 걸리는 시간은 어림이라 서로 견주는 데만 쓰세요.' : kind === 'merge' ? '진짜 ClickHouse 25.8에 240가지 순서로 넣어 보고, 조각 수와 답이 모두 같은 것을 확인한 규칙이에요.' : kind === 'lake' ? '진짜 Parquet 파일의 묶음마다 적힌 값으로 확인한 숫자예요. 진짜 도구는 여기에 더해, 폴더와 묶음 말고 더 잘게도 건너뛸 수 있어요.' : '브라우저에서 진짜로 100만 줄을 만들어 정렬하고, ClickHouse의 규칙대로 셌어요. 진짜 ClickHouse 25.8에 같은 줄을 넣고 재 본 숫자와 거의 같아요.'}</p>
        </aside>
      </div>
    </div>
  );
}
