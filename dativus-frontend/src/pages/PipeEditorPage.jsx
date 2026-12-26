import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ReactFlowProvider } from '@xyflow/react';
import PipeCanvas from '../components/pipe/PipeCanvas';
import CodePane from '../components/pipe/CodePane';
import PipeReview from '../components/pipe/PipeReview';
import RunTray from '../components/pipe/RunTray';
import StepPane from '../components/pipe/StepPane';
import { askPipe } from '../api/pipeDocs';
import { pipeFlow } from '../api/pipeDocs';
import { usePipeDoc } from '../hooks/usePipeDoc';
import { feeders, readers } from '../utils/pipeFlow';
import * as P from '../utils/pipe';
import { review } from '../utils/pipeReview';
import { ISSUE_COLOR } from '../utils/issueColor';
import { slugOf, toCode } from '../utils/pipeCode';
import * as R from '../utils/pipeRun';
import { toDbt } from '../utils/pipeDbt';
import { zip } from '../utils/zip';
import './erdEditor.css';
import './pipeEditor.css';

const SAVED = { saved: '저장됨', dirty: '저장 대기', saving: '저장 중…', offline: '저장 못 함', conflict: '다른 창에서 고침', missing: '없는 파이프라인' };
const TRAY = 'pipe-tray', wantTray = () => { try { return localStorage.getItem(TRAY) !== 'off'; } catch { return true; } };
const GROUPS = ['가져오기', '다듬기', '지키기', '저장'];

/** 지난 날 채우기: 돌릴 명령을 만들어 준다 */
function Refill({ doc, slug, say }) {
  const [yesterday] = useState(() => new Date(Date.now() - 86400000).toLocaleDateString('sv'));
  const [first, setFirst] = useState(`${yesterday.slice(0, 8)}01`), [last, setLast] = useState(yesterday);
  const days = Math.round((Date.parse(last) - Date.parse(first)) / 86400000) + 1, unsafe = doc.nodes.filter(n => n.kind === 'save' && (n.conf.mode === 'append' || P.wipesPast(doc, n.id)));
  const line = `python ${slug}.py ${first} ${last}`;
  const copy = async () => { try { await navigator.clipboard.writeText(line); say('명령을 복사했어요.'); } catch { say('복사하지 못했어요. 직접 골라 복사해 주세요.', true); } };
  if (!doc.nodes.some(n => n.kind === 'save')) return null;
  return (
    <details className="pp-refill"><summary>지난 날 다시 채우기</summary>
      <div className="pp-pair"><input type="date" value={first} aria-label="이 날부터" onChange={e => e.target.value && setFirst(e.target.value)} /><span>~</span><input type="date" value={last} aria-label="이 날까지" onChange={e => e.target.value && setLast(e.target.value)} /></div>
      {!(days > 0) ? <p className="ed-hint">끝나는 날이 더 빨라요.</p> : <>
        {unsafe.length > 0 && <p className="pp-verdict bad">지금 저장 방법으로는 돌리지 마세요. {unsafe[0].conf.mode === 'append' ? '이미 있는 날이 두 번 쌓여요' : '마지막 날만 남아요'}.</p>}
        <pre>{line}</pre><button type="button" onClick={copy}>복사</button>
        <p className="ed-hint">{days}일을 하루씩 차례로 처리해요. Airflow에서는 실행할 때 first와 last에 날짜를 적으면 돼요. 처음 만들었을 때나, 계산 방법을 바꿨을 때 써요 (백필).</p></>}
    </details>
  );
}

export default function PipeEditorPage() {
  const { id } = useParams(), navigate = useNavigate();
  const [others, setOthers] = useState([]);
  useEffect(() => { pipeFlow().then(setOthers).catch(() => {}); }, [id]);
  const d = usePipeDoc(id), { doc, edit, say, undo, redo } = d;
  const [tab, setTab] = useState('edit');
  const [pick, setPickId] = useState(''), [look, setLook] = useState(null), [showCode, setShowCode] = useState(true), [tray, setTray] = useState(wantTray);
  const centerRef = useRef(null);
  const setPick = useCallback((n) => { setPickId(n); if (n) setTab('edit'); }, []);
  const shaped = useMemo(() => (doc ? P.shape(doc) : { at: {}, order: [] }), [doc]), { at, order } = shaped;
  const code = useMemo(() => (doc ? toCode(d.title, doc) : null), [doc, d.title]);
  // ── 예시 데이터로 돌려 보기 ──
  const day = doc ? R.sampleDay(doc) : '';
  const raw = useMemo(() => (doc ? R.samplesOf(doc) : null), [doc]);
  const read = useMemo(() => (raw ? R.readSample(doc, raw) : null), [doc, raw]);
  const run = useMemo(() => (read ? R.rehearse(doc, read.sources, R.parse('date', day)) : null), [doc, read, day]);
  const [open, skipped] = useMemo(() => {
    const all = doc ? review(doc, shaped, run) : [], gone = new Set(doc?.ignored);
    return [all.filter(f => !gone.has(f.key)), all.filter(f => gone.has(f.key))];
  }, [doc, shaped, run]);
  const marks = useMemo(() => { const out = {}; open.forEach(f => { (out[f.node] ||= { count: 0, color: ISSUE_COLOR[f.level] }).count++; }); return out; }, [open]);
  const fix = (f) => { edit(f.fix); setPickId(f.node); setLook({ all: true }); say(`고쳤어요: ${f.doing.replaceAll('`', '')}. 마음에 안 들면 되돌리기를 누르세요.`); };
  const openTray = (on) => { setTray(on); try { localStorage.setItem(TRAY, on ? 'on' : 'off'); } catch { /* 기억 못 해도 된다 */ } };
  const setSample = (change, tag) => edit(x => ({ ...x, sample: { day: null, tables: {}, ...x.sample, ...change(x.sample) } }), tag);
  const dbt = useMemo(() => (doc ? toDbt(d.title, doc) : null), [doc, d.title]);
  const node = doc?.nodes.find(n => n.id === pick), nameOf = (n) => n.name || P.brief(n) || P.KINDS[n.kind].name;

  useEffect(() => {
    const key = (ev) => {
      if (!(ev.ctrlKey || ev.metaKey) || ev.target.closest('input, textarea, select')) return;
      const k = ev.key.toLowerCase();
      if (k === 'z') { ev.preventDefault(); (ev.shiftKey ? redo : undo)(); }
      if (k === 'y') { ev.preventDefault(); redo(); }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  // ── 말로 그리기 ──
  const [words, setWords] = useState(''), [asking, setAsking] = useState(false), [drawn, setDrawn] = useState(null);
  const turn = useRef(0);
  const stop = () => { turn.current++; setAsking(false); setDrawn(null); };
  const ask = async (ev) => {
    ev.preventDefault();
    if (!words.trim() || asking) return;
    const mine = ++turn.current;
    setAsking(true); setDrawn(null); say('');
    try {
      const tables = doc.nodes.filter(n => n.kind === 'table' && n.conf.table && n.conf.columns.length).map(n => ({ name: n.conf.table, columns: n.conf.columns.filter(c => c.name).map(({ name, kind }) => ({ name, kind })) }));
      const got = await askPipe(words.trim(), tables);
      if (turn.current !== mine) return;
      if (got.doc) setDrawn(got); else say(got.note.replaceAll('`', ''), true);
    } catch (e) { if (turn.current === mine) say(e.status === 429 ? '잠깐만요, 너무 빨리 물었어요. 조금 뒤에 다시 해 주세요.' : '지금은 알아듣지 못했어요. 잠시 뒤 다시 해 주세요.', true); } finally { if (turn.current === mine) setAsking(false); }
  };
  const draw = () => {
    edit(x => P.arrange({ nodes: drawn.doc.nodes, edges: drawn.doc.edges, schedule: { ...x.schedule, ...drawn.schedule } }));
    if (d.title === '새 파이프라인') d.setTitle(words.trim().slice(0, 40));
    stop(); setWords(''); setPickId(''); setLook({ all: true });
    say('그렸어요. 아래 예시 데이터로 결과를 확인해 보세요. 마음에 안 들면 되돌리기를 누르세요.');
  };

  const add = (kind) => {
    if (doc.nodes.length >= P.MAX_NODES) { say(`상자는 ${P.MAX_NODES}개까지 놓을 수 있어요.`, true); return; }
    // 고른 상자의 오른쪽에. 자리가 찼으면 아래로
    const place = node && P.KINDS[kind].inputs.length ? { x: node.x + 310, y: node.y } : node ? { x: node.x, y: node.y + 180 } : centerRef.current();
    while (doc.nodes.some(n => Math.abs(n.x - place.x) < 250 && Math.abs(n.y - place.y) < 140)) place.y += 170;
    const made = P.addNode(doc, kind, place, node && P.KINDS[kind].inputs.length ? node.id : '');
    edit(() => made.doc);
    setPick(made.id);
    setLook(node && doc.edges.some(e => e.from === node.id) ? { all: true } : { id: made.id });      // 가운데에 끼우면 뒤가 밀리니 전체를 다시 보인다
  };
  const link = useCallback((from, to, port) => {
    const got = P.link(doc, from, to, port);
    if (got.why) { say(got.why, true); return; }
    edit(() => got.doc);
    setPick(to);
  }, [doc, edit, say, setPick]);
  const move = useCallback((spots) => edit(x => P.moveNodes(x, spots)), [edit]);
  const files = () => {
    const slug = slugOf(d.title, doc), url = URL.createObjectURL(new Blob([zip([...code.files, ...dbt.files.map(f => ({ ...f, name: `dbt/${f.name}` }))])], { type: 'application/zip' })), a = document.createElement('a');
    a.href = url; a.download = `${slug}.zip`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    say(code.left ? `${slug}.zip으로 받았어요. 덜 된 상자 ${code.left}개는 빠졌어요.` : `${slug}.zip으로 받았어요. 처음이라면 _tables.sql로 표를 만든 뒤 돌려 주세요.`);
  };

  if (d.status === 'missing') return <div className="ed-empty"><p>없는 파이프라인이에요. 지워졌거나 다른 사람의 것이에요.</p><button onClick={() => navigate('/pipes')}>내 파이프라인 목록으로</button></div>;
  if (!doc) return <div className="ed-empty"><p>{d.status === 'offline' ? '불러오지 못했어요. 잠시 뒤 새로고침해 주세요.' : '불러오는 중…'}</p></div>;
  const named = (kind) => [...new Set(doc.nodes.filter(n => n.kind === kind && n.conf.table).map(n => n.conf.table))], me = { id, reads: named('table'), saves: named('save') }, fed = feeders(others, me), next = readers(others, me);
  const bad = order.filter(n => at[n].errors.length), s = doc.schedule, setS = (change) => edit(x => ({ ...x, schedule: { ...x.schedule, ...change } }), 'type');

  return (
    <div className="ed-page">
      <header className="ed-top">
        <button onClick={() => navigate('/pipes')} aria-label="내 파이프라인 목록">←</button>
        <input className="ed-name" value={d.title} maxLength={80} aria-label="파이프라인 이름" onChange={ev => d.setTitle(ev.target.value)} />
        <button onClick={undo} disabled={!d.canUndo} title="Ctrl+Z">되돌리기</button>
        <button onClick={redo} disabled={!d.canRedo} title="Ctrl+Y">다시</button>
        <button onClick={() => { edit(P.arrange); setLook({ all: true }); }} disabled={doc.nodes.length < 2}>자리 정리</button>
        <button onClick={() => setShowCode(v => !v)} aria-pressed={showCode}>코드 {showCode ? '숨기기' : '보기'}</button>
        <button onClick={() => openTray(!tray)} aria-pressed={tray}>예시 데이터 {tray ? '숨기기' : '보기'}</button>
        <button onClick={files} disabled={!doc.nodes.length}>파일로 받기</button>
        <span className={`ed-status ${d.status} pp-status`} role="status">{SAVED[d.status]}{d.status === 'offline' && <button onClick={d.retry}>다시 저장</button>}</span>
      </header>
      {d.status === 'conflict' && <p className="ed-bar bad" role="alert">다른 창에서 먼저 고쳤어요. <button onClick={() => d.settle(false)}>그쪽 것 불러오기</button><button onClick={() => d.settle(true)}>지금 이 화면 것으로 저장</button></p>}
      <div className="pp-palette">{GROUPS.map(g => <div key={g} role="group" aria-label={g}><span>{g}</span>{Object.entries(P.KINDS).filter(([, k]) => k.group === g).map(([k, v]) => <button key={k} title={v.hint} onClick={() => add(k)}>+ {v.name}</button>)}</div>)}</div>
      <div className={`ed-body pp-body${showCode ? '' : ' wide'}${tray && doc.nodes.length ? ' trayed' : ''}`}>
        {showCode && <CodePane code={code} dbt={dbt} picked={pick} />}
        <section className="ed-mid" aria-label="파이프라인 그림">
          <form className="ed-talk" onSubmit={ask}>
            <input value={words} maxLength={500} onChange={ev => { setWords(ev.target.value); setDrawn(null); }} aria-label="말로 그리기" placeholder="말로 그리기 — 예: 주문에서 취소 빼고 날짜별 매출을 daily_sales에 저장해줘" />
            {asking ? <button key="stop" type="button" onClick={stop}>그만</button> : <button key="ask" className="ed-main" disabled={!words.trim()}>그려 보기</button>}
          </form>
          {asking && <p className="ed-thinking" role="status"><span className="ed-wait" />알아듣는 중이에요.</p>}
          {drawn && <div className="pp-drawn" role="region" aria-label="이렇게 그릴게요">
            <b>이렇게 읽었어요</b>
            <ol>{drawn.doing.map((t, i) => <li key={i}>{t.split(/(`[^`]+`)/).map((x, k) => (x.startsWith('`') ? <code key={k}>{x.slice(1, -1)}</code> : x))}</li>)}</ol>
            {drawn.note && <p className="pp-verdict bad">{drawn.note.replaceAll('`', '')}</p>}
            <div className="ed-flags"><button type="button" className="ed-main" onClick={draw}>{doc.nodes.length ? '지금 그림 대신 그리기' : '그리기'}</button><button type="button" onClick={stop}>그만두기</button></div>
          </div>}
          <div className="ed-canvas">
            <ReactFlowProvider><PipeCanvas doc={doc} at={at} counts={tray ? run?.at : null} marks={marks} stopped={tray ? run?.failed?.id : ''} picked={pick} onPick={setPick} onMove={move} onLink={link} look={look} centerRef={centerRef} /></ReactFlowProvider>
            {!doc.nodes.length && <div className="ed-blank"><p>어디서 가져올지부터 놓아 주세요.</p><button className="ed-main" onClick={() => add('table')}>+ DB 표 읽기</button><button onClick={() => edit(x => ({ ...P.sample(x.schedule.start), schedule: x.schedule }))}>예시 넣어 보기: 날짜별 매출</button></div>}
            {d.notice && <p key={d.notice.at} className={`ed-toast${d.notice.bad ? ' bad' : ''}`} role={d.notice.bad ? 'alert' : 'status'}>{d.notice.text}<button onClick={() => say('')} aria-label="닫기">×</button></p>}
          </div>
        </section>
        {tray && doc.nodes.length > 0 && <RunTray doc={doc} at={at} node={node} run={run} raw={raw} sources={read.sources} bad={read.bad} day={day} edited={!!doc.sample} onPick={setPick} onClose={() => openTray(false)}
          onDay={d2 => setSample(() => ({ day: d2 }), 'day')} onRows={(key, rows) => setSample(old => ({ tables: { ...old?.tables, [key]: rows } }), `rows:${key}`)} onReset={() => edit(x => Object.fromEntries(Object.entries(x).filter(([k]) => k !== 'sample')))} />}
        <aside className="ed-right">
          <div className="ed-tabs" role="tablist">
            <button role="tab" aria-selected={tab === 'edit'} onClick={() => setTab('edit')}>고치기</button>
            <button role="tab" aria-selected={tab === 'review'} onClick={() => setTab('review')}>점검 {open.length > 0 && <b>{open.length}</b>}</button>
          </div>
          {tab === 'review' ? <PipeReview open={open} skipped={skipped} unfinished={bad.length} name={n => nameOf(doc.nodes.find(x => x.id === n))} onLook={n => { setPickId(n); setLook({ id: n }); }} onFix={fix}
            onIgnore={(key, on) => edit(x => ({ ...x, ignored: on ? [...new Set([...(x.ignored || []), key])].slice(-300) : (x.ignored || []).filter(k => k !== key) }))} />
            : node ? <StepPane key={node.id} node={node} issues={open.filter(f => f.node === node.id)} onReview={() => setTab('review')} info={at[node.id]} input={Object.fromEntries(Object.entries(at[node.id].from).map(([p, f]) => [p, at[f]?.cols || []]))}
            before={Object.entries(at[node.id].from).map(([port, f]) => ({ port, id: f, name: nameOf(doc.nodes.find(n => n.id === f)) }))}
            onConf={c => edit(x => P.setConf(x, node.id, c), `conf:${node.id}`)} onName={name => edit(x => P.setNode(x, node.id, { name }), `name:${node.id}`)} onCut={port => edit(x => P.cut(x, node.id, port))} onPick={setPick}
            onDrop={() => { edit(x => P.dropNode(x, node.id)); setPick(''); say('상자를 지웠어요. 되돌리기로 살릴 수 있어요.'); }} /> : (
            <div className="ed-side pp-side">
              <h2>언제 돌릴까</h2>
              <select value={s.every} aria-label="언제 돌릴까" onChange={ev => setS({ every: ev.target.value, ...(ev.target.value === 'after' ? { wait: fed.map(f => f.table) } : {}) })}><option value="day">매일</option>{(fed.length > 0 || s.every === 'after') && <option value="after">앞 파이프라인이 끝나면</option>}<option value="week">매주 월요일</option><option value="none">직접 돌릴 때만</option></select>
              {s.every !== 'none' && s.every !== 'after' && <input type="time" value={s.at} aria-label="시각" onChange={ev => ev.target.value && setS({ at: ev.target.value })} />}
              <p className="ed-hint">{s.every === 'after' ? `${(s.wait || []).join(', ') || '앞의 표'}이(가) 새로 채워지면 바로 돌아요. 앞에서 처리한 날들을 그대로 이어받아요.` : s.every === 'none' ? '예약하지 않아요. Airflow 화면에서 직접 돌려요.' : s.every === 'week' ? '지난 7일을 하루씩 처리해요.' : '어제 하루치를 처리해요. 실패하면 5분 뒤에 세 번까지 다시 해요.'}</p>
              {s.every !== 'after' && fed.length > 0 && <p className="ed-hint">{fed.map(f => `${f.table}은(는) “${f.by[0].title}”이 채워요`).join(', ')}. 그것이 끝난 뒤에 돌게 하려면 “앞 파이프라인이 끝나면”을 고르세요.</p>}
              {next.length > 0 && <p className="ed-hint">여기서 채운 표를 읽는 파이프라인: {next.map(x => x.title).join(', ')}. 칸을 바꾸면 그쪽도 확인하세요.</p>}
              <Refill doc={doc} slug={slugOf(d.title, doc)} say={say} />
              {bad.length > 0 && <><h3>마저 채울 상자 {bad.length}개</h3><ul className="ed-rels">{bad.map(n => <li key={n}><button type="button" onClick={() => { setPick(n); setLook({ id: n }); }}>{nameOf(doc.nodes.find(x => x.id === n))} <small>{at[n].errors[0]}</small></button></li>)}</ul></>}
              <h3>쓰는 법</h3>
              <ul className="ed-tips">
                <li><b>상자를 고르고 위의 단추를 누르면</b> 그 뒤에 이어져요.</li>
                <li><b>오른쪽 점을 다른 상자로 끌면</b> 선이 이어져요.</li>
                <li><b>상자를 누르면</b> 여기서 고치고, 코드의 그 부분이 밝아져요.</li>
                <li>코드는 그림에서 만들어져서 <b>읽기만</b> 할 수 있어요.</li>
              </ul>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
