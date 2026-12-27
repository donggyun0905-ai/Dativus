import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { createBoard } from '../api/boardDocs';
import { savePlan } from '../api/dqPlan';
import { listErds } from '../api/erdDocs';
import Change from '../components/link/Change';
import Code from '../components/quality/Code';
import { useWorld } from '../hooks/useWorld';
import { factTables, suggest } from '../utils/board';
import { clickTables } from '../utils/bigCode';
import { toBundle } from '../utils/bundle';
import { forGym, readForGym } from '../utils/gymErd';
import { gapsOf } from '../utils/link';
import { factsOf } from '../utils/mart';
import { tablesOf } from '../utils/quality';
import { planOf } from '../utils/qualityPlan';
import { START } from '../utils/stream';
import { ownTables } from '../utils/streamOwn';
import { zip } from '../utils/zip';
import './erdEditor.css';
import './sqlGym.css';
import './mart.css';
import './quality.css';
import './link.css';

const TABS = ['한눈에 보기', '바꾸면 깨지는 곳', '한 묶음으로 받기'];
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const stream = () => { try { return { ...START, ...JSON.parse(localStorage.getItem('dativus.stream')) }; } catch { return START; } };
const save = (title, files) => { const url = URL.createObjectURL(new Blob([zip(files)], { type: 'application/zip' })), a = document.createElement('a'); a.href = url; a.download = `${title.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'project'}.zip`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); };
const some = (l, n = 3) => `${l.slice(0, n).join(', ')}${l.length > n ? ` 외 ${l.length - n}` : ''}`;

function Look({ world, onOpen, onNew, onFix, busy }) {
  const s = useMemo(() => { const ddl = forGym(world.sql).ddl, doc = readForGym(ddl), plan = world.plan && planOf(ddl, world.plan); return { gaps: gapsOf(world), n: doc.tables.length, facts: factsOf(ddl), dated: tablesOf(ddl), plan, flows: ownTables(ddl), clicks: clickTables(ddl), can: factTables(ddl).length > 0 }; }, [world]);
  const checks = s.plan?.tables.reduce((n, t) => n + t.checks.length, 0) || 0;
  const rows = [
    ['erd', 'ERD', `표 ${s.n}개`, true, '열기'],
    ['pipe', '파이프라인', world.pipes.length ? some(world.pipes.map(p => p.title)) : '이 표들을 읽거나 채우는 것이 없어요', !!world.pipes.length, world.pipes.length ? '열기' : '그리러 가기'],
    ['mart', '분석용 표', s.facts.length ? `${s.facts[0].table}부터 만들 수 있어요` : '이어진 기록 표가 없어요', null, '설계 보기'],
    ['quality', '데이터 지킴이', s.plan ? (checks ? `${some(s.plan.tables.map(t => t.table))} · 검사 ${checks}개` : '켜 둔 검사가 없어요') : s.dated.length ? '아직 고르지 않았어요' : '날짜 칸이 있는 표가 없어요', !!checks, checks ? '열기' : '고르러 가기'],
    ['stream', '실시간', s.flows.length ? `${some(s.flows.map(t => t.table))}을(를) 실어 나를 수 있어요` : '기본 키가 한 칸인 표가 없어요', null, '코드 보기'],
    ['big', 'ClickHouse', s.clicks.length ? `${some(s.clicks.map(t => t.table))}을(를) 옮길 수 있어요` : '옮길 만한 기록 표가 없어요', null, '표 모양 보기'],
    ['board', '대시보드', world.boards.length ? some(world.boards.map(b => b.title)) : '아직 없어요', !!world.boards.length, world.boards.length ? '열기' : s.can ? '추천으로 만들기' : ''],
    ['cloud', '배포', '설정은 ERD와 따로예요', null, '열기'],
  ];
  return (
    <>
      <h2>{s.gaps.length ? `이어진 곳에서 볼 것 ${s.gaps.length}개` : '이어진 곳에 빈틈이 없어요'}</h2>
      {!s.gaps.length && <p>{world.pipes.length || world.boards.length ? '파이프라인과 대시보드가 쓰는 표를 모두 지키고 있고, 검사하는 때도 맞아요.' : '아직 이어진 것이 없어서 견줄 것이 없어요. 아래에서 하나씩 만들어 보세요.'}</p>}
      <ul className="ln-gaps">{s.gaps.map((g, i) => <li key={i}><i className={g.level === '위험' ? 'warn' : ''}>{g.level}</i><div><b>{g.what}</b><p>{g.why}</p><div className="dq-row">{g.fix && <button className="ed-main" disabled={busy} onClick={() => onFix(g.fix)}>{g.doing}</button>}<button onClick={() => onOpen(g.tool, g.id)}>열어 보기</button></div></div></li>)}</ul>
      <h2>이 ERD에서 나온 것</h2>
      <ol className="ln-line">{rows.map(([k, name, what, made, go]) => <li key={k} className={made ? 'on' : ''}><b>{name}</b><span>{what}</span>{go && <button disabled={busy} onClick={() => (k === 'board' && !world.boards.length ? onNew() : onOpen(k, k === 'pipe' ? world.pipes[0]?.id : k === 'board' ? world.boards[0]?.id : ''))}>{go}</button>}</li>)}</ol>
    </>
  );
}
function Bundle({ world }) {
  const { facts, flows } = useMemo(() => { const { ddl } = forGym(world.sql); return { facts: factsOf(ddl), flows: ownTables(ddl) }; }, [world]), [mart, setMart] = useState(''), [flow, setFlow] = useState(''), [name, setName] = useState('README.md');
  const b = useMemo(() => toBundle(world, world.title, today(), stream(), { mart, stream: flow }), [world, mart, flow]), now = b.files.find(f => f.name === name) || b.files[0];
  return (
    <>
      <div className="mart-ask"><h2>파일 {b.files.length}개</h2><button className="ed-main" onClick={() => save(world.title, b.files)}>한 묶음으로 받기</button>{facts.length > 1 && <label>분석할 기록 <select value={mart || facts[0].table} onChange={e => setMart(e.target.value)}>{facts.map(f => <option key={f.table}>{f.table}</option>)}</select></label>}{flows.length > 1 && <label>실시간으로 나를 표 <select value={flow || flows[0].table} onChange={e => setFlow(e.target.value)}>{flows.map(f => <option key={f.table}>{f.table}</option>)}</select></label>}</div>
      <table className="ln-parts"><thead><tr><th>폴더</th><th>무엇</th><th>어디서 왔나</th></tr></thead><tbody>{b.parts.map(p => <tr key={p.dir}><td><code>{p.dir}</code></td><td>{p.title} {p.n}개</td><td>{p.from}</td></tr>)}</tbody></table>
      <label className="dq-pick">파일 <select value={now.name} onChange={e => setName(e.target.value)}>{b.files.map(f => <option key={f.name}>{f.name}</option>)}</select></label>
      <Code language={/\.py$/.test(now.name) ? 'python' : /\.sql$/.test(now.name) ? 'sql' : /\.md$/.test(now.name) ? 'markdown' : /\.json$/.test(now.name) ? 'json' : /\.ya?ml$/.test(now.name) ? 'yaml' : 'ini'}>{now.text}</Code>
    </>
  );
}

export default function LinkPage() {
  const navigate = useNavigate(), [params, setParams] = useSearchParams(), id = params.get('erd') || '', [erds, setErds] = useState([]), [tab, setTab] = useState(0), [said, setSaid] = useState(''), [busy, setBusy] = useState(false), { world, failed, again } = useWorld(id);
  useEffect(() => { listErds().then(setErds).catch(() => setSaid('내 ERD 목록을 열지 못했어요.')); }, []);
  const q = id ? `?erd=${encodeURIComponent(id)}` : '', open = (tool, x) => navigate({ erd: id ? `/erd/${id}` : '/erd', pipe: x ? `/pipes/${x}` : '/pipes', mart: `/marts${q}`, quality: `/quality${q}`, stream: `/stream${q}`, big: `/big${q}`, board: x ? `/boards?id=${x}` : '/boards', cloud: '/cloud' }[tool]);
  const act = async (go) => { setBusy(true); setSaid(''); try { await go(); } catch (e) { setSaid(e.message); } finally { setBusy(false); } };
  const make = () => act(async () => { const doc = suggest(forGym(world.sql).ddl), b = await createBoard({ title: `${world.title} 대시보드`.slice(0, 80), source: id || 'shop', doc }); navigate(`/boards?id=${b.id}`); }), fix = (plan) => act(async () => { await savePlan(id || 'shop', plan); setSaid('데이터 지킴이에 저장했어요'); again(); });
  return (
    <div className="ed-page gym mart dq ln">
      <header className="ed-top"><h1>하나로 잇기</h1>
        <label>자료 <select value={id} onChange={e => { setSaid(''); setParams(e.target.value ? { erd: e.target.value } : {}); }}><option value="">연습용 가게</option>{erds.map(d => <option key={d.id} value={d.id}>내 ERD: {d.title}</option>)}</select></label>
        <span className={`ed-status ${/못했|멈췄|않았/.test(said) ? 'offline' : ''}`}><span role="status">{said}</span><button onClick={() => navigate('/chat')}>채팅방으로</button></span></header>
      {failed && <p className="ed-bar bad" role="alert">이 ERD에서 나온 것들을 다 읽지 못했어요. 빠뜨린 채로 괜찮다고 할 수 없어서 멈췄어요. {failed} <button onClick={again}>다시 읽기</button></p>}
      {world?.stop && <p className="ed-bar bad" role="alert">{world.title}: {world.stop}</p>}
      <div className="gym-body">
        <main className="gym-main">
          <div className="mart-tabs" role="tablist">{TABS.map((t, i) => <button key={t} role="tab" aria-selected={tab === i} onClick={() => setTab(i)}>{t}</button>)}</div>
          <div className="gym-out">
            {!world && !failed && <p>이어진 것을 모으는 중…</p>}
            {world && !world.stop && !failed && (tab === 0 ? <Look world={world} onOpen={open} onNew={make} onFix={fix} busy={busy} /> : tab === 1 ? <Change key={id} world={world} onOpen={open} onDone={again} onSaid={setSaid} /> : <Bundle key={id} world={world} />)}
          </div>
        </main>
        <aside className="gym-side mart-why">
          {tab === 0 && <><h2>왜 이어서 보나요</h2><p>도구 하나씩은 멀쩡해도 <b>사이가 비어 있을 수 있어요.</b> 대시보드는 있는데 그 표를 지키는 검사가 없거나, 표를 채우기 전에 검사가 먼저 돌거나요. 하나만 봐서는 보이지 않아요.</p><p>이렇게 어디서 와서 어디로 가는지 따라가는 것을 <b>리니지</b>(데이터의 족보)라고 해요.</p></>}
          {tab === 1 && <><h2>이름 하나가 왜 무서운가요</h2><p>칸 이름을 바꾸면 앱은 바로 오류가 나서 알아채요. 그런데 뒤에 있는 대시보드는 <b>오류 없이 다른 숫자</b>를 보여 주기도 해요. 취소를 빼던 조건이 풀려서 매출이 커지는 식이에요.</p><p>그래서 바꾸기 전에 <b>누가 이 칸을 쓰는지</b>부터 봐요.</p><h2>어떻게 찾나요</h2><p>ERD를 진짜로 바꿔 본 다음, 도구마다 앞뒤의 결과를 견줘요. 이름이 비슷하다고 짐작하지 않아요.</p><h2>못 찾는 것</h2><p>Dativus에 저장하지 않은 것은 몰라요. 앱 코드, 다른 사람의 SQL, 이미 Grafana에 올린 대시보드는 따로 찾아보세요. 파이프라인은 표 이름이 같으면 같은 표로 봐요.</p></>}
          {tab === 2 && <><h2>무엇이 들어 있나요</h2><p>저장해 둔 것이 있으면 그것으로, 없으면 처음 추천으로 만들어요. 화면마다 받는 것과 같은 파일이에요.</p><h2>다 쓸 필요는 없어요</h2><p>하루 수만 건이면 원본 표, 파이프라인, 검사, 대시보드로 충분해요. Kafka와 ClickHouse는 그것으로 느리거나 늦을 때 더하세요. 도구가 늘면 지킬 것도 늘어요.</p></>}
        </aside>
      </div>
    </div>
  );
}
