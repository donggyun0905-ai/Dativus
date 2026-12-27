import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { keepTry, listTries } from '../api/sqlGym';
import { CloudSettings, CloudView } from '../components/cloud/Cloud';
import { DeploySettings, DeployView } from '../components/cloud/Deploy';
import Drill from '../components/cloud/Drill';
import Plan, { PlanText } from '../components/cloud/Plan';
import { RestoreSettings, RestoreView } from '../components/cloud/Restore';
import Code from '../components/quality/Code';
import { CLOUD, toCloudFiles } from '../utils/cloudCode';
import { CHANGES, MISSIONS, reviewCloud, reviewDeploy, reviewRestore, runCloud, runRestore } from '../utils/cloudPlan';
import { RESTORE } from '../utils/drills';
import { DEPLOY, runDeploy } from '../utils/deploySim';
import { zip } from '../utils/zip';
import './erdEditor.css';
import './sqlGym.css';
import './mart.css';
import './quality.css';
import './stream.css';
import './big.css';
import './board.css';
import './cloud.css';

const TABS = ['새 판 내보내기', '인프라와 비용', '되살리기', '바꾸기 전에 보기', '사고 훈련', '문제 풀기', '코드 받기'], KINDS = ['deploy', 'cloud', 'restore'], FIRST = { deploy: DEPLOY, cloud: CLOUD, restore: RESTORE }, REVIEW = { deploy: reviewDeploy, cloud: reviewCloud, restore: reviewRestore }, SETTINGS = { deploy: DeploySettings, cloud: CloudSettings, restore: RestoreSettings };
const BEGIN = Object.fromEntries(MISSIONS.filter(m => m.start).map(m => [m.id, { ...FIRST[m.kind], ...m.start }])), USE = { lakeGb: '100', logGb: '1', natGb: '20', outGb: '10', scanTb: '0', airflow: false };
const save = (files) => { const url = URL.createObjectURL(new Blob([zip(files)], { type: 'application/zip' })), a = document.createElement('a'); a.href = url; a.download = 'data_platform.zip'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); };
const numbers = (u) => Object.fromEntries(Object.entries(u).map(([k, v]) => [k, typeof v === 'boolean' ? v : Number(v) || 0]));

function Tips({ list, lock, onFix }) {
  if (!list.length) return <p>짚을 것이 없어요.</p>;
  return <ul className="st-tips">{list.map(t => <li key={t.what}><i>{t.level}</i><b>{t.what}</b><p>{t.why}</p>{t.fix && !Object.keys(t.fix).some(k => lock.includes(k)) && <button onClick={() => onFix(t.fix)}>{t.doing}</button>}</li>)}</ul>;
}
function Files({ cfg }) {
  const files = toCloudFiles(cfg), [name, setName] = useState('infra/db.tf'), now = files.find(f => f.name === name) || files[0], bad = reviewCloud(cfg).filter(t => t.level === '위험').length;
  return (
    <>
      <div className="mart-ask"><h2>Terraform과 GitHub Actions</h2><button className="ed-main" onClick={() => save(files)}>파일로 받기</button><label>파일 <select value={now.name} onChange={e => setName(e.target.value)}>{files.map(f => <option key={f.name}>{f.name}</option>)}</select></label></div>
      {bad > 0 && <p className="dq-no" role="status">“인프라와 비용”에서 고른 설정에 위험한 것이 {bad}개 있어요. 먼저 고치고 받으세요.</p>}
      <p><b>진짜 AWS에 적용하면 돈이 들어요.</b> README의 “돈 들이지 않고 먼저 해 보기”는 AWS를 흉내 내는 서버를 내 컴퓨터에 띄워 거기에 적용해요. 진짜 계정에는 닿지 않아요.</p>
      <Code language={/\.sh$/.test(now.name) ? 'bash' : /\.ya?ml$/.test(now.name) ? 'yaml' : /\.md$/.test(now.name) ? 'markdown' : 'ini'}>{now.text}</Code>
    </>
  );
}

export default function CloudPage() {
  const navigate = useNavigate(), [tab, setTab] = useState(0), [mineOf, setMine] = useState(FIRST), [use, setUse] = useState(USE), [mission, setMission] = useState(MISSIONS[0].id), [work, setWork] = useState({}), [tries, setTries] = useState({}), [graded, setGraded] = useState(null), [hint, setHint] = useState(''), [said, setSaid] = useState('');
  useEffect(() => { listTries().then(l => setTries(Object.fromEntries(l.map(t => [t.id, t])))).catch(() => setSaid('푼 기록을 열지 못했어요. 문제는 풀 수 있어요.')); }, []);
  const m = MISSIONS.find(x => x.id === mission), at = tab === 5, kind = at ? m.kind : KINDS[tab] || '', cfg = at ? work[m.id] || BEGIN[m.id] || CLOUD : mineOf[kind] || CLOUD, lock = at ? m.lock || [] : [], r = kind === 'deploy' ? runDeploy(cfg) : kind === 'cloud' ? runCloud(cfg, at ? {} : numbers(use)) : kind === 'restore' ? runRestore(cfg) : null, tips = REVIEW[kind]?.(cfg) || [], Settings = SETTINGS[kind];
  const change = (patch) => { const next = { ...cfg, ...patch }; if (at) { setWork({ ...work, [m.id]: next }); setGraded(null); } else setMine({ ...mineOf, [kind]: next }); }, solved = (id) => tries[`cloud:${id}`]?.solved, next = MISSIONS.slice(MISSIONS.indexOf(m) + 1).find(x => !solved(x.id)) || MISSIONS.find(x => x !== m && !solved(x.id)), result = graded && graded.id === m.id ? graded : null;
  const keep = (d, sql, ok) => { const id = `cloud:drill-${d.id}`; setTries(t => ({ ...t, [id]: { solved: t[id]?.solved || ok } })); keepTry({ id, sql, ok }).then(() => setSaid(''), () => setSaid('기록을 저장하지 못했어요. 계속 할 수 있어요.')); };
  const mark = (ok, what, pick) => { const id = `cloud:${m.id}`; setGraded({ id: m.id, ok, pick }); setTries(t => ({ ...t, [id]: { solved: t[id]?.solved || ok } })); keepTry({ id, sql: what, ok }).then(() => setSaid(''), () => setSaid('기록을 저장하지 못했어요. 계속 풀 수 있어요.')); }, go = (id) => { setMission(id); setHint(''); setGraded(null); };
  return (
    <div className="ed-page gym mart st bd cl">
      <header className="ed-top"><h1>배포 연습장</h1>{tab < 3 && <button onClick={() => setMine({ ...mineOf, [kind]: FIRST[kind] })}>처음 설정으로</button>}<span className={`ed-status ${said ? 'offline' : ''}`}>{said}<button onClick={() => navigate('/chat')}>채팅방으로</button></span></header>
      <div className="gym-body">
        <nav className="gym-list" aria-label="설정">{Settings ? <Settings cfg={cfg} lock={lock} onChange={change} /> : <p className="bd-dim">{tab === 6 ? '“인프라와 비용”에서 고른 설정으로 코드를 만들어요.' : '가운데에서 골라 주세요.'}</p>}</nav>
        <main className="gym-main">
          <div className="mart-tabs" role="tablist">{TABS.map((t, i) => <button key={t} role="tab" aria-selected={tab === i} onClick={() => setTab(i)}>{t}</button>)}</div>
          <div className="gym-out">
            {at && <section className="st-mission"><div className="mart-ask"><label>문제 <select value={m.id} onChange={e => go(e.target.value)}>{[['deploy', '새 판 내보내기'], ['cloud', '인프라와 비용'], ['restore', '되살리기'], ['plan', '바꾸기 전에 보기']].map(([k, t]) => <optgroup key={k} label={t}>{MISSIONS.filter(x => x.kind === k).map(x => <option key={x.id} value={x.id}>{solved(x.id) ? '✓ ' : ''}{MISSIONS.indexOf(x) + 1}. {x.title}</option>)}</optgroup>)}</select></label><span>{MISSIONS.length}개 가운데 {MISSIONS.filter(x => solved(x.id)).length}개 풀었음</span></div>
              <h2>{m.title}</h2><p>{m.ask}</p>
              {m.kind === 'plan' ? <ol className="quiz-options">{m.options.map((o, i) => { const c = CHANGES.find(x => x.id === o); return <li key={o}><button disabled={!!result} className={result && o === m.pick ? 'right' : result?.pick === o ? 'wrong' : ''} onClick={() => mark(o === m.pick, c.say, o)}><i>{i + 1}</i><span>{c.say}</span></button></li>; })}</ol>
                : <><p>왼쪽 설정을 바꿔서 풀어요. 흐리게 보이는 것은 바꿀 수 없어요.</p><div className="dq-row"><button className="ed-main" onClick={() => mark(!!m.goal(r), JSON.stringify(cfg))}>채점받기</button><button onClick={() => { const w = { ...work }; delete w[m.id]; setWork(w); setGraded(null); }}>처음부터</button>{hint !== m.id && <button onClick={() => setHint(m.id)}>귀띔</button>}</div>{hint === m.id && <p className="gym-hints">{m.hint}</p>}</>}
              {result && <div className={`gym-verdict ${result.ok ? 'ok' : 'no'}`} role="status"><b>{result.ok ? '풀었어요' : '아직이에요'}</b><p>{result.ok || m.kind === 'plan' ? m.why : '문제에 적힌 숫자와 아래 결과를 견줘 보세요.'}</p>{!result.ok && m.kind === 'plan' && <button onClick={() => setGraded(null)}>다시 풀기</button>}{result.ok && next && <button className="ed-main" onClick={() => go(next.id)}>다음 문제: {next.title}</button>}</div>}
              {m.kind === 'plan' && result && <PlanText c={CHANGES.find(x => x.id === m.pick)} />}</section>}
            {kind === 'deploy' && <DeployView r={r} />}
            {kind === 'cloud' && <CloudView r={r} use={at ? USE : use} onUse={at ? () => {} : setUse} />}
            {kind === 'restore' && <RestoreView r={r} />}
            {tab === 3 && <Plan />}
            {tab === 4 && <Drill tries={tries} onKeep={keep} />}
            {tab === 6 && <Files cfg={mineOf.cloud} />}
          </div>
        </main>
        <aside className="gym-side mart-why">
          {r && (!at || m.id === 'open') && <><h2>살펴볼 것</h2><Tips list={tips} lock={lock} onFix={change} /></>}
          {kind === 'deploy' && <><h2>낱말 셋</h2><p><b>롤링</b>은 서버를 하나씩 바꿔요. 돈이 더 안 들지만, 되돌릴 때도 하나씩이에요.</p><p><b>블루·그린</b>은 새 서버를 옆에 다 띄우고 한 번에 옮겨요. 되돌리기가 한순간이에요.</p><p><b>카나리</b>는 몇 %만 먼저 보내요. 틀려도 적은 사람만 겪어요.</p><h2>흉내와 진짜</h2><p>nginx와 서버 네 대를 진짜로 띄워 재 봤어요. 준비를 확인하며 하나씩 바꾸면 0건, 확인하지 않으면 188건(흉내 200건)이었어요. 나쁜 판을 30초 내보냈을 때는 카나리 5%가 23건(셈 15건), 블루·그린이 310건(300건)이었어요.</p></>}
          {kind === 'cloud' && <><h2>돈이 새는 곳</h2><p>클라우드 비용의 대부분은 쓴 만큼이 아니라 <b>켜 둔 만큼</b>이에요. DB, NAT, 관리형 Airflow는 아무도 안 써도 시간마다 나가요.</p><p>연습이 끝나면 꼭 지우세요. 비용 알림은 알려만 주고 멈춰 주지는 않아요.</p></>}
          {kind === 'restore' && <><h2>두 숫자를 먼저 정해요</h2><p><b>얼마나 잃어도 되나(RPO)</b>와 <b>얼마나 멈춰도 되나(RTO)</b>를 사업하는 사람과 정하고, 거기에 맞춰 준비해요.</p><h2>흉내와 진짜</h2><p>차례와 무엇을 잃는지는 진짜 PostgreSQL로 해 본 그대로예요. 걸리는 시간은 어림이라, 내 DB로 한 번 되살려 재 보세요. 그 훈련을 하는 스크립트가 “코드 받기”의 restore.sh예요.</p></>}
          {tab === 4 && <><h2>사고가 났을 때</h2><p><b>번지는 것을 먼저 멈추고</b>, 무슨 일인지 보고, 되돌리고, 다시 안 나게 해요. 까닭을 다 알 때까지 기다리지 않아요.</p><p>한 사람은 고치고, 한 사람은 알리고, 한 사람은 시각과 한 일을 적어요. 누구 탓인지는 찾지 않아요.</p></>}
          {!r && tab !== 4 && <><h2>코드로 만드는 인프라</h2><p>화면에서 눌러 만든 것은 누가 언제 왜 바꿨는지 남지 않아요. 코드로 적어 두면 바꾸기 전에 함께 읽고, 똑같이 다시 만들 수 있어요.</p><p><b>장부(state)</b>에는 지금 무엇이 만들어져 있는지 적혀 있어요. Terraform은 코드와 장부를 견줘서 할 일을 정해요.</p></>}
        </aside>
      </div>
    </div>
  );
}
