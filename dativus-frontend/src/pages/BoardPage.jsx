import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { createBoard, getBoard, listBoards, removeBoard, saveBoard } from '../api/boardDocs';
import { getErd, listErds } from '../api/erdDocs';
import { keepTry, listTries } from '../api/sqlGym';
import Chart from '../components/board/Chart';
import Editor from '../components/board/Editor';
import Tricks from '../components/board/Tricks';
import ResultTable from '../components/gym/ResultTable';
import useGymDb from '../hooks/useGymDb';
import useRun from '../hooks/useRun';
import { NEW_BOARD, cardSql, factOf, fill, lastSql, limitsOf, pickOf, rangeOf, reviewCard, sayCard, suggest, titleOf, valuesSql } from '../utils/board';
import { toAlerts, toGrafana, toSqlFile } from '../utils/boardGrafana';
import { DDL } from '../utils/gymData';
import { cannot, forGym } from '../utils/gymErd';
import './erdEditor.css';
import './sqlGym.css';
import './mart.css';
import './quality.css';
import './stream.css';
import './board.css';

const save = (name, text) => { const url = URL.createObjectURL(new Blob([text], { type: 'application/octet-stream' })), a = document.createElement('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); };
const newId = () => `c${Date.now().toString(36)}`;
const next = (d) => new Date(Date.parse(d) + 86400000).toISOString().slice(0, 10);

/** 자료(연습용 가게나 내 ERD)를 연다 */
function useSource(id) {
  const [got, setGot] = useState(null);
  useEffect(() => { if (!id || id === 'shop') return undefined; let on = true; getErd(id).then(d => { if (!on) return; const stop = cannot(d.sql); setGot({ id, title: d.title, stop, ddl: stop ? '' : forGym(d.sql).ddl }); }, e => on && setGot({ id, stop: e.message, ddl: '' })); return () => { on = false; }; }, [id]);
  return id === 'shop' ? { id, title: '연습용 가게', ddl: DDL, stop: '' } : got?.id === id ? got : null;
}

/** SQL 글이 바뀔 때만 돌린다. text: SQL들의 JSON */
function useTexts(text, ask, ready) { const steps = useMemo(() => { const l = JSON.parse(text); return l.length ? l.map(sql => ({ ask: sql, soft: true })) : null; }, [text]); return { steps, out: useRun(steps, ask, ready) }; }
/** 카드들을 예시 데이터로 돌린다 → 카드 번호 → {rows, error, sql} */
function useCards(ddl, cards, days, today, only, ask, ready) {
  const names = JSON.stringify([...new Set(cards.map(c => c.fact))].sort()), { facts, first } = useMemo(() => { const l = ddl ? JSON.parse(names).map(t => [t, factOf(ddl, t)]).filter(([, f]) => f) : []; return { facts: l, first: l.length ? l.map(([, f]) => ({ ask: lastSql(f), soft: true })) : null }; }, [ddl, names]);
  const ends = useRun(first, ask, ready), last = ends?.results?.map(r => (r.cols[0] === 'last' ? r.rows[0]?.[0] : null)).filter(Boolean).sort().at(-1) || '';
  const range = last ? rangeOf({ days, today }, next(last)) : null, jobs = range ? cards.map(c => { const f = facts.find(([t]) => t === c.fact)?.[1], sql = f && cardSql(f, c, only, t => factOf(ddl, t)); return { id: c.id, sql: sql ? fill(sql, range) : '' }; }).filter(x => x.sql) : [];
  const text = JSON.stringify(jobs.map(x => x.sql)), { steps, out } = useTexts(text, ask, ready);      // 제목이나 목표만 고칠 때는 다시 세지 않는다
  const got = {}; if (out?.results) jobs.forEach((j, i) => { const r = out.results[i]; got[j.id] = r.cols[1] === 'ok' ? { sql: j.sql, error: r.rows[0][2] } : { sql: j.sql, rows: r.rows, cols: r.cols }; });
  return { got, range, last, busy: !!steps && !out, failed: out?.error || ends?.error };
}

/** 전체 조건으로 고를 수 있는 칸과 값 */
function useLimits(ddl, cards, own, ask, ready) {
  const { list, steps } = useMemo(() => { const all = ddl ? limitsOf([...new Set(cards.map(c => c.fact))].map(t => factOf(ddl, t)).filter(Boolean)) : [], at = all.find(x => x.own === own); return { list: all, steps: at ? [{ ask: valuesSql(at.f, at.d), soft: true }] : null }; }, [ddl, cards, own]), out = useRun(steps, ask, ready), r = out?.results?.[0];
  return { list, values: r && r.cols[0] === 'v' ? r.rows.map(x => String(x[0])) : [] };
}

export default function BoardPage() {
  const navigate = useNavigate(), [params, setParams] = useSearchParams(), id = params.get('id') || '', [list, setList] = useState([]), [erds, setErds] = useState([]), [tries, setTries] = useState({}), [live, setLive] = useState(null), [said, setSaid] = useState(''), [pick, setPick] = useState(''), [tab, setTab] = useState(0), [text, setText] = useState(''), [heard, setHeard] = useState(null), [tables, setTables] = useState(false), wait = useRef(null);
  useEffect(() => { listBoards().then(setList).catch(() => setSaid('저장된 대시보드를 열지 못했어요.')); listErds().then(setErds).catch(() => {}); listTries().then(l => setTries(Object.fromEntries(l.map(t => [t.id, t])))).catch(() => {}); }, []);
  useEffect(() => { if (!id) return undefined; let on = true; getBoard(id).then(d => on && setLive({ ...d, doc: { ...NEW_BOARD, ...d.doc } }), e => on && setSaid(e.message)); return () => { on = false; }; }, [id]);
  const flush = useCallback(() => { const w = wait.current; if (!w) return; clearTimeout(w.clock); wait.current = null; saveBoard(w.id, { title: w.title.trim() || '이름 없음', source: w.source, doc: w.doc }).then(() => setSaid('저장했어요'), e => setSaid(`저장하지 못했어요. ${e.message}`)); }, []);
  useEffect(() => flush, [id, flush]);
  const now = id ? (live?.id === id ? live : null) : null, change = (patch) => { const n = { ...now, ...patch }; setLive(n); setList(l => l.map(b => (b.id === n.id ? { ...b, title: n.title } : b))); clearTimeout(wait.current?.clock); wait.current = { ...n, clock: setTimeout(flush, 700) }; setSaid('저장하는 중…'); };
  const src = useSource(now?.source || ''), ddl = src?.ddl || '', doc = now?.doc || NEW_BOARD, gym = useGymDb(!src || src.stop ? undefined : src.id === 'shop' ? null : ddl), db = { ask: gym.ask, ready: gym.phase === 'ready' }, run = useCards(ddl, doc.cards, doc.days, doc.today, doc.only?.value ? doc.only : null, db.ask, db.ready), limits = useLimits(ddl, doc.cards, doc.only?.own || '', db.ask, db.ready), setDoc = (d) => change({ doc: { ...doc, ...d } }), cards = doc.cards, card = cards.find(c => c.id === pick) || cards[0];
  const ready = doc.only?.value ? doc : { ...doc, only: null }, alerts = ddl ? toAlerts(ddl, ready, now?.title || '') : '';
  const make = async (source) => { setSaid(''); try { let sql = DDL; if (source !== 'shop') { const d = await getErd(source), stop = cannot(d.sql); if (stop) { setSaid(stop); return; } sql = forGym(d.sql).ddl; } const first = suggest(sql); if (!first) { setSaid('날짜가 있는 기록 표가 없어서 대시보드를 만들 수 없어요.'); return; } const b = await createBoard({ title: source === 'shop' ? '연습용 가게' : `${erds.find(e => e.id === source)?.title || ''} 대시보드`.slice(0, 80), source, doc: first }); setList(l => [{ id: b.id, title: b.title, source }, ...l]); setParams({ id: b.id }); setTab(0); } catch (e) { setSaid(e.message); } };
  const drop = async () => { try { clearTimeout(wait.current?.clock); wait.current = null; await removeBoard(id); setList(l => l.filter(b => b.id !== id)); setParams({}); setSaid('지웠어요'); } catch (e) { setSaid(e.message); } };
  const patch = (c, p) => setDoc({ cards: cards.map(x => (x.id === c.id ? { ...x, ...p } : x)) }), add = (c) => { const n = { ...c, id: newId() }; setDoc({ cards: [...cards, n] }); setPick(n.id); }, move = (c, by) => { const i = cards.indexOf(c), to = i + by; if (to < 0 || to >= cards.length) return; const l = [...cards]; [l[i], l[to]] = [l[to], l[i]]; setDoc({ cards: l }); };
  const tell = () => { const r = sayCard(ddl, text, card?.fact); setHeard(r); if (r?.card && cards.length < 24) { const n = { ...r.card, id: newId() }; setDoc({ cards: [...cards, n], ...(r.days ? { days: Math.min(730, Math.max(1, r.days)) } : {}) }); setPick(n.id); setText(''); } };
  const keep = (t, sql, ok) => { const key = `board:${t.id}`; setTries(x => ({ ...x, [key]: { solved: x[key]?.solved || ok } })); keepTry({ id: key, sql, ok }).catch(() => setSaid('맞힌 기록을 저장하지 못했어요.')); };
  return (
    <div className="ed-page gym mart st bo">
      <header className="ed-top"><h1>대시보드 만들기</h1>
        <label>열기 <select value={id} onChange={e => { setPick(''); setHeard(null); setTab(0); setParams(e.target.value ? { id: e.target.value } : {}); }}><option value="">고르세요</option>{list.map(b => <option key={b.id} value={b.id}>{b.title}</option>)}</select></label>
        <label>새로 <select value="" onChange={e => e.target.value && make(e.target.value)}><option value="">자료 고르기</option><option value="shop">연습용 가게</option>{erds.map(d => <option key={d.id} value={d.id}>내 ERD: {d.title}</option>)}</select></label>
        {now && ddl && <><button className="ed-main" onClick={() => save('grafana_dashboard.json', JSON.stringify(toGrafana(ddl, ready, now.title), null, 2))}>Grafana로 받기</button><button onClick={() => save('grafana_clickhouse.json', JSON.stringify(toGrafana(ddl, ready, now.title, 'click'), null, 2))}>ClickHouse용</button>{alerts && <button onClick={() => save('grafana_alerts.yaml', alerts)}>경보 받기</button>}<button disabled={!run.range} onClick={() => save('dashboard.sql', toSqlFile(ddl, ready, run.range))}>SQL로 받기</button></>}
        <span className={`ed-status ${/못했|없어서|없는/.test(said) ? 'offline' : ''}`}><span role="status">{said}</span><button onClick={() => navigate('/chat')}>채팅방으로</button></span></header>
      <div className="gym-body">
        <main className="gym-main">
          <div className="mart-tabs" role="tablist">{['대시보드', '속는 그래프'].map((t, i) => <button key={t} role="tab" aria-selected={tab === i} onClick={() => setTab(i)}>{t}</button>)}</div>
          <div className="gym-out">
            {tab === 1 && <Tricks tries={tries} onKeep={keep} />}
            {tab === 0 && !id && <div className="bo-card"><h3>내 자료로 대시보드를 만들어 보세요</h3><p>위의 “새로”에서 자료를 고르면, 어울리는 숫자와 그래프를 골라 바로 그려 드려요. 표에 든 것은 지어낸 예시예요. 진짜 숫자는 Grafana로 받아서 보세요.</p><button className="ed-main" onClick={() => make('shop')}>연습용 가게로 시작</button></div>}
            {tab === 0 && now && <>
              <div className="bo-bar"><label>이름 <input value={now.title} maxLength={80} onChange={e => change({ title: e.target.value })} /></label><label>기간 <select value={doc.days} onChange={e => setDoc({ days: Number(e.target.value) })}>{[...new Set([7, 14, 28, 30, 56, 91, 182, 364, doc.days])].sort((a, b) => a - b).map(n => <option key={n} value={n}>{n}일</option>)}</select></label>{limits.list.length > 0 && <label>전체 조건 <select value={doc.only?.own || ''} onChange={e => { const x = limits.list.find(l => l.own === e.target.value); setDoc({ only: x ? { own: x.own, says: x.says, value: '' } : null }); }}><option value="">없음</option>{limits.list.map(l => <option key={l.own} value={l.own}>{l.says}</option>)}</select>{doc.only?.own && <select aria-label="조건의 값" value={doc.only.value} onChange={e => setDoc({ only: { ...doc.only, value: e.target.value } })}><option value="">고르세요</option>{[...new Set([...limits.values, ...(doc.only.value ? [doc.only.value] : [])])].map(v => <option key={v}>{v}</option>)}</select>}</label>}<label><input type="checkbox" checked={doc.today} onChange={e => setDoc({ today: e.target.checked })} /> 오늘도 넣기</label><label><input type="checkbox" checked={tables} onChange={e => setTables(e.target.checked)} /> 표로 보기</label>{run.last && <span>자료는 {run.last}까지</span>}<button className="ed-del" onClick={drop}>대시보드 지우기</button></div>
              {src?.stop ? <p role="alert" className="dq-no">{src.stop}</p> : <form className="bo-bar" onSubmit={e => { e.preventDefault(); if (text.trim()) tell(); }}><div className="bo-say"><input aria-label="말로 카드 더하기" value={text} maxLength={200} placeholder="말로 더하기: 도시별 매출 막대로, 최근 14일 주문 수 날마다" onChange={e => setText(e.target.value)} /><button className="ed-main" disabled={!text.trim() || cards.length >= 24}>더하기</button></div>
                {heard && <p className={`bo-heard ${heard.why || heard.missed ? 'dq-no' : ''}`} role="status">{heard.why || `이렇게 읽었어요: ${heard.heard.join(', ')}.`}{heard.missed && ` “${heard.missed}”은(는) 알아듣지 못해서 넣지 않았어요.`}</p>}</form>}
              {gym.phase === 'broken' && <p role="alert" className="dq-no">돌려 보는 곳을 열지 못했어요. <button onClick={gym.again}>다시 열기</button></p>}
              {run.failed && <p role="alert" className="dq-no">{run.failed.say} {run.failed.raw}</p>}
              <div className={`bo-grid12 n${Math.min(4, cards.filter(c => c.kind === 'number').length)}`}>{cards.map(c => { const f = ddl ? factOf(ddl, c.fact) : null, g = run.got[c.id], bad = f ? reviewCard(f, c, ready, g).filter(t => t.level !== '제안').length : 0; return (
                <section key={c.id} className={`bo-card ${c.kind} ${c.kind === 'line' && c.split ? 'wide' : ''} ${c === card ? 'on' : ''}`}><header><button aria-pressed={c === card} onClick={() => setPick(c.id)}>{c.title || (f ? titleOf(f, c) : '없어진 표')}</button>{bad > 0 && <em>살펴볼 것 {bad}</em>}</header>
                  {!f ? <p className="bo-none">ERD에서 이 표를 찾지 못했어요.</p> : g?.error ? <p className="dq-no">{g.error}</p> : !g ? <p className="bo-none">{run.last === '' && !run.busy && db.ready ? '자료가 없어요.' : '세는 중…'}</p> : tables ? <ResultTable cols={g.cols} rows={g.rows} /> : <Chart kind={c.kind} rows={g.rows} zero={c.zero} days={doc.days} wide={c.kind === 'line' && !!c.split} goal={c.kind === 'number' || !c.split ? c.goal : null} under={c.under} unit={f && pickOf(f, c).m.unit} />}</section>); })}</div>
              {src && !src.stop && !cards.length && <p>카드가 없어요. 위에 말로 적거나 <button onClick={() => { const s = suggest(ddl); if (s) setDoc({ cards: s.cards }); }}>처음 추천 다시 넣기</button></p>}
              {ddl && cards.length > 0 && cards.length < 24 && <p className="bo-add"><button onClick={() => add({ fact: card.fact, kind: 'number', measure: 'count', skip: [] })}>빈 카드 더하기</button></p>}</>}
          </div>
        </main>
        <aside className="gym-side mart-why">{tab === 0 && now && card && ddl ? <Editor key={card.id} ddl={ddl} card={card} board={ready} got={run.got[card.id]} sql={run.got[card.id]?.sql || ''} onChange={p => patch(card, p)} onBoard={setDoc} onDrop={() => setDoc({ cards: cards.filter(c => c !== card) })} onMove={by => move(card, by)} /> : <><h2>좋은 대시보드</h2><p><b>누가 무엇을 정하려고 보나</b>부터 적으세요. 보고 나서 아무것도 달라지지 않는 숫자는 빼는 편이 나아요.</p><p>맨 위에는 숫자 서너 개, 그 아래에 흐름, 그 아래에 나눠 본 것을 두면 위에서 아래로 읽혀요.</p><p>자료가 언제까지 들어왔는지 꼭 보여 주세요. 멈춘 대시보드는 없는 것보다 위험해요.</p><h2>Grafana로 받은 뒤</h2><p>Grafana에서 Dashboards → New → Import에 파일을 올리고, PostgreSQL 데이터 소스를 고르면 돼요. 읽기만 할 수 있는 계정으로 이으세요.</p></>}</aside>
      </div>
    </div>
  );
}
