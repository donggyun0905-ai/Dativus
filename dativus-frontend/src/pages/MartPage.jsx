import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import SyntaxHighlighter from 'react-syntax-highlighter';
import { github } from 'react-syntax-highlighter/dist/esm/styles/hljs';
import { createErd, getErd, listErds } from '../api/erdDocs';
import ResultTable from '../components/gym/ResultTable';
import StarPicture from '../components/mart/StarPicture';
import useGymDb from '../hooks/useGymDb';
import { DDL } from '../utils/gymData';
import { cannot, forGym } from '../utils/gymErd';
import { compare } from '../utils/gymGrade';
import { changeDemo, checksSql, compareSql, design, designMany, factsOf, summaryOf, withDay } from '../utils/mart';
import { toDag, toPipe } from '../utils/martPipe';
import { createPipe } from '../api/pipeDocs';
import { zip } from '../utils/zip';
import './erdEditor.css';
import './sqlGym.css';
import './mart.css';

const TABS = ['그림', '앞뒤 견주기', '값이 바뀌면', '여러 기록 함께', '요약 표', 'SQL', 'Airflow'], SQLS = ['표 만들기', '처음 채우기', '매일 채우기'], today = () => new Date().toLocaleDateString('sv');
const Code = ({ children, language = 'sql' }) => <div className="mart-code"><SyntaxHighlighter language={language} style={github} customStyle={{ margin: 0, padding: 12, background: '#f7f8fb', overflow: 'visible' }}>{children}</SyntaxHighlighter></div>;

/** 고른 기록과 설계. 자료나 고른 것이 바뀔 때만 다시 셈한다 */
function useMart(ddl, table, roles, history) {
  const facts = useMemo(() => (ddl ? factsOf(ddl) : []), [ddl]), opts = useMemo(() => ({ roles, history }), [roles, history]);
  const fact = (facts.find(f => f.table === table) || facts[0])?.table || '', mart = useMemo(() => (fact ? design(ddl, fact, opts) : null), [ddl, fact, opts]);
  return { facts, fact, opts, mart };
}

/** 같은 물음을 두 표로 돌려 본다 */
function Compare({ mart, ask, ready }) {
  const [link, setLink] = useState(''), [out, setOut] = useState(null), c = useMemo(() => compareSql(mart, link), [mart, link]);
  useEffect(() => {
    if (!ready || !c) return undefined;
    let on = true;
    const checks = checksSql(mart);
    ask('many', { steps: [mart.ddl, withDay(mart.fill, today()), { ask: c.before }, { ask: c.after }, ...checks.map(k => ({ ask: k.sql }))] }).then(r => on && setOut(r.error ? { c, error: r.error } : { c, before: r.results[0], after: r.results[1], same: compare(r.results[1], r.results[0]).ok, checks: checks.map((k, i) => ({ what: k.what, pair: r.results[2 + i].rows[0].map(Number) })) }));
    return () => { on = false; };
  }, [mart, c, ask, ready]);
  if (!c) return <p>날짜도, 나눠 볼 칸도 없어서 견줄 물음을 만들지 못했어요.</p>;
  const got = out?.c === c ? out : null, bad = got?.checks?.filter(k => Math.abs(k.pair[0] - k.pair[1]) > 0.01) || [];
  return (
    <>
      <div className="mart-ask"><h2>“{c.ask}”</h2>{mart.fact.links.length > 1 && <label>나눠 볼 것 <select value={link} onChange={e => setLink(e.target.value)}><option value="">알아서</option>{mart.fact.links.map(l => <option key={l.n} value={l.n}>{l.d.says} ({l.n})</option>)}</select></label>}</div>
      {!got && <p>예시 데이터를 넣고 두 가지로 돌려 보는 중…</p>}
      {got?.error && <div className="gym-verdict no"><b>돌려 보지 못했어요</b><p>{got.error.say}</p><pre>{got.error.raw}</pre></div>}
      {got && !got.error && (got.same && !bad.length
        ? <div className="gym-verdict ok"><b>답이 같아요</b><p>{got.checks.map(k => `${k.what} ${k.pair[0].toLocaleString()} = ${k.pair[1].toLocaleString()}`).join(' · ')}</p></div>
        : <div className="gym-verdict no"><b>답이 달라요. 이 설계는 그대로 쓰지 마세요</b><p>{bad.map(k => `${k.what}: 원본 ${k.pair[0].toLocaleString()}, 분석용 ${k.pair[1].toLocaleString()}`).join(' · ') || '물음의 답이 원본과 달라요.'}</p></div>)}
      <p>{c.joins[1] < c.joins[0] ? `표를 잇는 횟수가 ${c.joins[0]}번에서 ${c.joins[1]}번으로 줄었어요.` : '이 물음은 잇는 횟수가 줄지 않아요. 대신 무엇을 묻든 “기록 표 + 필요한 설명 표”로 모양이 늘 같고, 날짜와 금액의 뜻이 하나로 정해져요.'}</p>
      <div className="mart-two">
        {[['지금 표로', c.before, c.joins[0], got?.before], ['분석용 표로', c.after, c.joins[1], got?.after]].map(([t, sql, n, r]) => <section key={t}><h3>{t} <span>표 잇기 {n}번</span></h3><Code>{sql}</Code>{r && <ResultTable {...r} rows={r.rows.slice(0, 12)} />}</section>)}
      </div>
    </>
  );
}

/** 회원이 이사하면 지난 매출은 어느 도시 것인가 */
function Change({ ddl, mart, opts, ask, ready }) {
  const able = useMemo(() => mart.dims.map(d => [d.table, changeDemo(ddl, mart.fact.source, opts, d.table, today())]).filter(([, x]) => x), [ddl, mart, opts]);
  const [pick, setPick] = useState(''), [out, setOut] = useState(null), now = able.find(([t]) => t === pick) || able[0], demo = now?.[1];
  useEffect(() => {
    if (!ready || !demo) return undefined;
    let on = true;
    Promise.all(['over', 'keep'].map(k => ask('many', { steps: demo[k] }))).then(l => on && setOut({ demo, list: l }));
    return () => { on = false; };
  }, [demo, ask, ready]);
  if (!demo) return <p>날짜가 있고 글자 값이 바뀔 수 있는 설명 표가 있어야 보여 줄 수 있어요.</p>;
  const got = out?.demo === demo ? out.list : null, who = got?.[0].results?.[0].rows[0]?.[0];
  return (
    <>
      <div className="mart-ask"><h2>{demo.says}의 {demo.col} 값이 내일 바뀌면, 지난 기록은 어느 쪽에 세어질까요?</h2>{able.length > 1 && <label>설명 표 <select value={now[0]} onChange={e => setPick(e.target.value)}>{able.map(([t]) => <option key={t}>{t}</option>)}</select></label>}</div>
      {!got && <p>값을 바꾸고 다시 채워 보는 중…</p>}
      {got?.some(r => r.error) && <p className="gym-verdict no">이 표로는 돌려 보지 못했어요. {got.find(r => r.error).error.raw}</p>}
      {got && !got.some(r => r.error) && <>
        <p>{demo.says} {who}번으로 해 봤어요. 바뀌기 전에는 이랬어요.</p><ResultTable {...got[0].results[1]} />
        <div className="mart-two">{[['덮어쓰기', got[0], '지난 기록까지 새 값으로 옮겨 갔어요. 간단하지만, 지난달 보고서의 숫자가 오늘 바뀌어요.'], ['이력 남기기', got[1], '지난 기록은 옛 값에 그대로 있어요. 줄이 늘고, 채울 때 날짜를 함께 봐야 해요.']].map(([t, r, why]) => <section key={t}><h3>{t}</h3><p>{why}</p><ResultTable {...r.results[2]} /><p className="mart-small">설명 표에 남은 줄</p><ResultTable {...r.results[3]} /></section>)}</div>
        <p>실무에서는 덮어쓰기를 SCD 1, 이력 남기기를 SCD 2라고 불러요. 오른쪽의 “바뀐 이력”에서 표마다 고를 수 있어요.</p></>}
    </>
  );
}

const download = (name, files) => { const url = URL.createObjectURL(new Blob([zip(files)], { type: 'application/zip' })), a = document.createElement('a'); a.href = url; a.download = `${name}.zip`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); };
/** 여러 단계를 돌려 결과를 받는다. key가 바뀌면 앞 결과는 버린다 */
function useRun(steps, ask, ready) {
  const [out, setOut] = useState(null);
  useEffect(() => { if (!ready || !steps) return undefined; let on = true; ask('many', { steps }).then(r => on && setOut({ steps, ...r })); return () => { on = false; }; }, [steps, ask, ready]);
  return out?.steps === steps ? out : null;
}
const Failed = ({ error }) => <div className="gym-verdict no"><b>돌려 보지 못했어요</b><p>{error.say}</p><pre>{error.raw}</pre></div>;

/** 기록 표 여러 개가 같은 설명 표를 나눠 쓰게 */
function Together({ ddl, facts, first, opts, ask, ready, onSave }) {
  const [more, setMore] = useState(null), near = useMemo(() => { const mine = design(ddl, first, opts).dims.map(d => d.table); return facts.filter(f => f.table !== first).map(f => [f, design(ddl, f.table, opts)]).filter(([, m]) => m.dims.some(d => mine.includes(d.table))).map(([f]) => f); }, [ddl, first, facts, opts]);
  const picked = more || near.slice(0, 1).map(f => f.table), chosen = picked.join('\n'), both = useMemo(() => (chosen ? designMany(ddl, [first, ...chosen.split('\n')], opts) : null), [ddl, first, chosen, opts]);
  const x = both?.across, steps = useMemo(() => (both && x?.wrong ? [both.ddl, withDay(both.fill, today()), { ask: x.truth }, { ask: x.wrong }, ...(x.right ? [{ ask: x.right }] : [])] : null), [both, x]), got = useRun(steps, ask, ready);
  if (!near.length) return <p>이 기록과 설명 표를 나눠 쓸 다른 기록이 없어요.</p>;
  return (
    <>
      <div className="mart-ask"><h2>함께 볼 기록을 고르세요</h2></div>
      <div className="mart-picks">{near.slice(0, 8).map(f => <label key={f.table}><input type="checkbox" checked={picked.includes(f.table)} onChange={e => setMore(e.target.checked ? [...picked, f.table].slice(-4) : picked.filter(t => t !== f.table))} /> {f.says}</label>)}</div>
      {both && <>
        <p>기록 표 {both.marts.length}개가 설명 표 {both.bus.rows.length}개를 나눠 써요. 여러 번 쓰인 설명 표가 두 기록을 나란히 볼 수 있게 해 줘요. 실무에서는 이 표를 버스 매트릭스라고 부르고, 설계를 의논할 때 가장 먼저 그려요.</p>
        <div className="gym-table mart-bus" tabIndex={0} role="region" aria-label="어느 기록이 어느 설명 표를 쓰나"><table><thead><tr><th>설명 표</th>{both.bus.facts.map(f => <th key={f.table}>{f.says}</th>)}</tr></thead><tbody>{both.bus.rows.map(r => <tr key={r.dim}><th>{r.dim} <small>{r.says}</small></th>{r.uses.map((u, i) => <td key={i} title={u} className={u ? 'yes' : ''}>{u ? '✓' : ''}</td>)}</tr>)}</tbody></table></div>
        <p><button className="ed-main" onClick={() => onSave(both)}>함께 ERD로 저장</button> <button onClick={() => download('fact_together', [{ name: '1_tables.sql', text: both.ddl }, { name: '2_first_fill.sql', text: both.fill }, ...(both.daily ? [{ name: '3_daily.sql', text: both.daily }] : [])])}>파일로 받기</button></p>
        {x?.wrong && <><h3>두 기록을 바로 이으면 안 되는 까닭</h3>{!got && <p>두 가지로 돌려 보는 중…</p>}{got?.error && <Failed error={got.error} />}
          {got?.results && <><div className="mart-two"><section><h3>따로 더하기 <span>맞음</span></h3><Code>{x.truth}</Code><ResultTable {...got.results[0]} /></section><section><h3>{x.by}(으)로 바로 잇기 <span>틀림</span></h3><Code>{x.wrong}</Code><ResultTable {...got.results[1]} /></section></div>
            <p>{x.by} 하나에 양쪽 기록이 여러 줄이라, 서로 곱해져서 불어났어요. 오류가 나지 않아서 더 위험해요.</p>{x.right && <><h3>그래서 이렇게 해요: 달마다 따로 더한 뒤 합치기</h3><Code>{x.right}</Code><ResultTable {...got.results[2]} rows={got.results[2].rows.slice(0, 12)} /></>}</>}</>}
      </>}
    </>
  );
}

const summarySteps = (mart, by) => { const s = summaryOf(mart, by); return { s, steps: s && [mart.ddl, withDay(mart.fill, today()), s.ddl, s.fill, { ask: s.sizes }, { ask: s.big }, { ask: s.small }, ...(s.people ? [{ ask: s.people.sql }] : [])] }; };
/** 하루에 한 번 미리 더해 두기 */
function Summary({ mart, ask, ready }) {
  const [by, setBy] = useState(null), { s, steps } = useMemo(() => summarySteps(mart, by), [mart, by]), got = useRun(steps, ask, ready);
  if (!s) return <p>날짜 칸이 없어서 하루 단위로 더해 둘 수 없어요.</p>;
  const r = got?.results, same = r && compare(r[2], r[1]).ok;
  return (
    <>
      <div className="mart-ask"><h2>{s.table}: {s.says}마다 한 줄</h2></div>
      <p>자주 보는 숫자를 하루에 한 번 미리 더해 두는 표예요. 대시보드가 느릴 때 만들어요. 기록이 수백만 줄이 되기 전에는 없어도 괜찮아요.</p>
      {mart.fact.links.length > 0 && <div className="mart-picks"><b>나눠 볼 것</b>{mart.fact.links.map(l => <label key={l.n}><input type="checkbox" checked={s.by.includes(l.n)} onChange={e => setBy(e.target.checked ? [...s.by, l.n] : s.by.filter(n => n !== l.n))} /> {l.d.says}</label>)}</div>}
      {!got && <p>만들어 보는 중…</p>}{got?.error && <Failed error={got.error} />}
      {r && <div className={`gym-verdict ${same ? 'ok' : 'no'}`}><b>{same ? '답이 같아요' : '답이 달라요. 이 요약은 쓰지 마세요'}</b><p>기록 {r[0].rows[0][0].toLocaleString()}줄이 요약 {r[0].rows[0][1].toLocaleString()}줄이 됐어요.{r[0].rows[0][1] > r[0].rows[0][0] * 0.7 ? ' 별로 줄지 않았어요. 나눠 볼 것을 줄이면 더 작아져요.' : ''}</p></div>}
      <div className="mart-two"><section><h3>만들기</h3><Code>{s.ddl}</Code></section><section><h3>매일 채우기</h3><Code>{s.daily}</Code></section></div>
      {r && s.people && <><h3>주의: {s.people.says} 수는 더하면 안 돼요</h3><p>여러 날 온 사람이 날마다 한 번씩 세어져요. 그래서 요약 표에 사람 수를 넣어 두고 더하면 부풀려져요.</p><ResultTable {...r[3]} /></>}
    </>
  );
}

export default function MartPage() {
  const navigate = useNavigate(), [params, setParams] = useSearchParams(), id = params.get('erd') || '';
  const [erds, setErds] = useState([]), [got, setGot] = useState(null), [tab, setTab] = useState(0), [table, setTable] = useState(''), [roles, setRoles] = useState({}), [history, setHistory] = useState([]), [busy, setBusy] = useState(false), [said, setSaid] = useState(''), [sql, setSql] = useState(0);
  useEffect(() => { listErds().then(setErds).catch(() => {}); }, []);
  useEffect(() => { if (!id) return undefined; let on = true; getErd(id).then(d => on && setGot({ id, title: d.title, stop: cannot(d.sql), ...(cannot(d.sql) ? {} : forGym(d.sql)) }), e => on && setGot({ id, stop: e.message })); return () => { on = false; }; }, [id]);
  const src = id ? (got?.id === id ? got : null) : { id: '', title: '연습용 가게', ddl: DDL, from: '' }, ddl = src?.ddl, { facts, fact, opts, mart } = useMart(ddl, table, roles, history);
  const db = useGymDb(!src || src.stop ? undefined : id ? ddl : null);
  const ready = db.phase === 'ready', lost = mart && db.missed.filter(m => [mart.fact.source, ...mart.dims.map(d => d.t.name)].some(t => t.toLowerCase() === m.table.toLowerCase()));
  const clear = () => { setRoles({}); setHistory([]); setSaid(''); };
  const save = async (what) => { setBusy(true); try { navigate(`/erd/${(await createErd({ title: `${src.title} 분석용`.slice(-80), sql: what.ddl })).id}`); } catch (e) { setSaid(e.message); setBusy(false); } };
  const pipe = async () => {
    const p = toPipe(mart, today());
    if (p.why) { setSaid(p.why); return; }
    setBusy(true);
    try { navigate(`/pipes/${(await createPipe({ title: mart.fact.table.slice(0, 80), doc: p.doc })).id}`); } catch (e) { setSaid(e.message); setBusy(false); }
  };
  const files = () => {
    download(mart.fact.table, [{ name: '1_tables.sql', text: mart.ddl }, { name: '2_first_fill.sql', text: mart.fill }, ...(mart.daily ? [{ name: '3_daily.sql', text: mart.daily }, { name: `${mart.fact.table.replace(/[^a-z0-9_]/g, '_')}_dag.py`, text: toDag(mart, today()) }] : []), { name: 'README.md', text: `# ${mart.fact.table}\n\n한 줄 = ${mart.fact.says} 하나\n\n원본 표와 같은 PostgreSQL에서 차례로 돌립니다.\n\n    psql -f 1_tables.sql\n    psql -v day=${today()} -f 2_first_fill.sql\n${mart.daily ? `    psql -v day=${today()} -f 3_daily.sql    # 날마다, 처리할 날을 넣어서. 여러 번 돌려도 같습니다\n\nAirflow로 돌리려면 3_daily.sql과 _dag.py를 dags 폴더에 넣습니다.\n` : ''}\n## 이렇게 나눈 까닭\n\n${mart.notes.map(n => `- **${n.text}** ${n.why}`).join('\n')}\n` }]);
  };
  return (
    <div className="ed-page gym mart">
      <header className="ed-top">
        <h1>분석용 표 만들기</h1>
        <label>자료 <select value={id} onChange={e => { clear(); setTable(''); setParams(e.target.value ? { erd: e.target.value } : {}); }}><option value="">연습용 가게</option>{erds.map(d => <option key={d.id} value={d.id}>내 ERD: {d.title}</option>)}</select></label>
        {mart && !mart.why && <><button className="ed-main" disabled={busy} onClick={() => save(mart)}>ERD로 저장</button><button disabled={busy} onClick={pipe}>파이프라인으로 보내기</button><button onClick={files}>파일로 받기</button></>}
        <span className={`ed-status ${said ? 'offline' : ''}`}>{said}<button onClick={() => navigate('/marts/quiz')}>설계 문제 풀기</button><button onClick={() => navigate('/chat')}>채팅방으로</button></span>
      </header>
      {src?.stop && <p className="ed-bar bad" role="alert">{src.title ? `${src.title}: ` : ''}{src.stop}</p>}
      {src?.from && <p className="gym-moved" role="status">{src.from}로 적은 ERD라서 PostgreSQL 모양으로 옮겨 설계했어요.</p>}
      {db.phase === 'broken' && <p className="ed-bar bad" role="alert">돌려 보는 곳을 열지 못했어요. 그림과 SQL은 볼 수 있어요. <button onClick={db.again}>다시 열기</button></p>}
      {lost?.length > 0 && <p className="ed-bar bad" role="status">예시를 만들지 못한 표가 있어서 견주기가 비어 보일 수 있어요: {lost.map(m => m.table).join(', ')}</p>}
      {src && !src.stop && !facts.length && <div className="mart-empty"><p><b>분석할 기록 표를 찾지 못했어요.</b></p><p>다른 표를 가리키는 관계(외래 키)가 있는 표가 있어야 해요. ERD에서 표끼리 이은 뒤 다시 와 주세요.</p>{id && <button className="ed-main" onClick={() => navigate(`/erd/${id}`)}>ERD 열기</button>}</div>}
      {mart && !mart.why && <div className="gym-body">
        <nav className="gym-list" aria-label="기록 표"><h2>무엇을 분석할까요</h2>{facts.map((f, i) => <button key={f.table} aria-current={f.table === fact ? 'true' : undefined} onClick={() => { clear(); setTable(f.table); }}><span><b>{f.says}</b>{i === 0 && <em>추천</em>}<small>{f.says === f.table ? '' : `${f.table} · `}{f.why}</small></span></button>)}</nav>
        <main className="gym-main">
          <div className="mart-tabs" role="tablist">{TABS.map((t, i) => <button key={t} role="tab" aria-selected={tab === i} onClick={() => setTab(i)}>{t}</button>)}</div>
          <div className="gym-out">
            {tab === 0 && <div className="mart-star" tabIndex={0} role="region" aria-label="분석용 표 그림"><StarPicture mart={mart} /></div>}
            {tab === 1 && <Compare key={`${id}${fact}`} mart={mart} ask={db.ask} ready={ready} />}
            {tab === 2 && <Change key={`${id}${fact}`} ddl={ddl} mart={mart} opts={opts} ask={db.ask} ready={ready} />}
            {tab === 3 && <Together key={`${id}${fact}`} ddl={ddl} facts={facts} first={fact} opts={opts} ask={db.ask} ready={ready} onSave={save} />}
            {tab === 4 && <Summary key={`${id}${fact}`} mart={mart} ask={db.ask} ready={ready} />}
            {tab === 5 && <div className="mart-picks" role="tablist">{SQLS.map((t, i) => <button key={t} role="tab" aria-selected={sql === i} onClick={() => setSql(i)}>{t}</button>)}</div>}
            {tab === 5 && sql === 0 && <Code>{mart.ddl}</Code>}
            {tab === 5 && sql === 1 && <><p><code>:&apos;day&apos;</code>에는 오늘 날짜를 넣어요.</p><Code>{mart.fill}</Code></>}
            {tab === 6 && (mart.daily ? <><p>날마다 새벽 6시에 어제 것을 채우는 예약이에요. “매일 채우기” SQL을 그대로 돌려요. 상자로 보면서 고치고 싶으면 위의 <b>파이프라인으로 보내기</b>를 누르세요. 그 그림은 자동 번호 대신 원래 번호로 잇고, 바뀐 이력은 옮기지 못해요.</p><Code language="python">{toDag(mart, today())}</Code></> : <p>날짜 칸이 없어서 하루치 예약을 만들 수 없어요.</p>)}
            {tab === 5 && sql === 2 && (mart.daily ? <><p>날마다 돌리는 SQL이에요. <code>:&apos;day&apos;</code>에 처리할 날을 넣어요. 며칠 뒤에 상태가 바뀌는 기록(취소, 환불)이 있다면 지난 며칠도 다시 돌려야 해요.</p><Code>{mart.daily}</Code></> : <p>날짜 칸이 없어서 하루치만 채울 수 없어요. 처음 채우기를 날마다 돌려야 해요.</p>)}
          </div>
        </main>
        <aside className="gym-side mart-why">
          <h2>이렇게 나눈 까닭</h2>
          <p><b>한 줄은 {mart.fact.says} 하나예요.</b> 가운데는 일어난 일(fact), 둘레는 그 일을 설명하는 것(dimension)이에요. 이 모양을 스타 스키마라고 불러요.</p>
          <ul>{mart.notes.map(n => <li key={n.text}><i className={n.kind === '조심' ? 'warn' : ''}>{n.kind}</i><div><b>{n.text.replaceAll('`', '')}</b><p>{n.why.replaceAll('`', '')}</p></div></li>)}</ul>
          {Object.entries(mart.roles).some(([, r]) => r.can) && <><h2>기록 안에 펼치기</h2>{Object.entries(mart.roles).filter(([, r]) => r.can).map(([t, r]) => <label key={t}><input type="checkbox" checked={r.role === 'fold'} onChange={e => setRoles({ ...roles, [t]: e.target.checked ? 'fold' : 'dim' })} /> {t}</label>)}</>}
          {mart.dims.length > 0 && <><h2>바뀐 이력 남기기</h2>{mart.dims.map(d => <label key={d.table}><input type="checkbox" checked={d.history} onChange={e => setHistory(e.target.checked ? [...history, d.table] : history.filter(x => x !== d.table))} /> {d.table}</label>)}</>}
          <h2>직접 그린 설계도 봐 드려요</h2>
          <p>ERD에서 표 이름을 fact_와 dim_으로 시작하면, 점검이 분석용 규칙으로 바뀌어 더하면 틀리는 숫자나 빠진 날짜를 짚어 줘요.</p>
        </aside>
      </div>}
    </div>
  );
}
