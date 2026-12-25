import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ReactFlowProvider } from '@xyflow/react';
import PipeCanvas from '../components/pipe/PipeCanvas';
import CodePane from '../components/pipe/CodePane';
import RunTray from '../components/pipe/RunTray';
import StepPane from '../components/pipe/StepPane';
import { usePipeDoc } from '../hooks/usePipeDoc';
import * as P from '../utils/pipe';
import { slugOf, toCode } from '../utils/pipeCode';
import * as R from '../utils/pipeRun';
import { zip } from '../utils/zip';
import './erdEditor.css';
import './pipeEditor.css';

const SAVED = { saved: '저장됨', dirty: '저장 대기', saving: '저장 중…', offline: '저장 못 함', conflict: '다른 창에서 고침', missing: '없는 파이프라인' };
const TRAY = 'pipe-tray', wantTray = () => { try { return localStorage.getItem(TRAY) !== 'off'; } catch { return true; } };
const GROUPS = ['가져오기', '다듬기', '저장'];

export default function PipeEditorPage() {
  const { id } = useParams(), navigate = useNavigate();
  const d = usePipeDoc(id), { doc, edit, say, undo, redo } = d;
  const [pick, setPick] = useState(''), [look, setLook] = useState(null), [showCode, setShowCode] = useState(true), [tray, setTray] = useState(wantTray);
  const centerRef = useRef(null);
  const { at, order } = useMemo(() => (doc ? P.shape(doc) : { at: {}, order: [] }), [doc]);
  const code = useMemo(() => (doc ? toCode(d.title, doc) : null), [doc, d.title]);
  // ── 예시 데이터로 돌려 보기 ──
  const day = doc ? R.sampleDay(doc) : '';
  const raw = useMemo(() => (doc && tray ? R.samplesOf(doc) : null), [doc, tray]);
  const read = useMemo(() => (raw ? R.readSample(doc, raw) : null), [doc, raw]);
  const run = useMemo(() => (read ? R.rehearse(doc, read.sources, R.parse('date', day)) : null), [doc, read, day]);
  const openTray = (on) => { setTray(on); try { localStorage.setItem(TRAY, on ? 'on' : 'off'); } catch { /* 기억 못 해도 된다 */ } };
  const setSample = (change, tag) => edit(x => ({ ...x, sample: { day: null, tables: {}, ...x.sample, ...change(x.sample) } }), tag);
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

  const add = (kind) => {
    if (doc.nodes.length >= P.MAX_NODES) { say(`상자는 ${P.MAX_NODES}개까지 놓을 수 있어요.`, true); return; }
    // 고른 상자의 오른쪽에. 자리가 찼으면 아래로
    const place = node && P.KINDS[kind].inputs.length ? { x: node.x + 310, y: node.y } : node ? { x: node.x, y: node.y + 180 } : centerRef.current();
    while (doc.nodes.some(n => Math.abs(n.x - place.x) < 250 && Math.abs(n.y - place.y) < 140)) place.y += 170;
    const made = P.addNode(doc, kind, place, node && P.KINDS[kind].inputs.length ? node.id : '');
    edit(() => made.doc);
    setPick(made.id);
    setLook({ id: made.id });
  };
  const link = useCallback((from, to, port) => {
    const got = P.link(doc, from, to, port);
    if (got.why) { say(got.why, true); return; }
    edit(() => got.doc);
    setPick(to);
  }, [doc, edit, say]);
  const move = useCallback((spots) => edit(x => P.moveNodes(x, spots)), [edit]);
  const files = () => {
    const slug = slugOf(d.title, doc), url = URL.createObjectURL(new Blob([zip(code.files)], { type: 'application/zip' })), a = document.createElement('a');
    a.href = url; a.download = `${slug}.zip`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    say(code.left ? `${slug}.zip으로 받았어요. 덜 된 상자 ${code.left}개는 빠졌어요.` : `${slug}.zip으로 받았어요. 처음이라면 _tables.sql로 표를 만든 뒤 돌려 주세요.`);
  };

  if (d.status === 'missing') return <div className="ed-empty"><p>없는 파이프라인이에요. 지워졌거나 다른 사람의 것이에요.</p><button onClick={() => navigate('/pipes')}>내 파이프라인 목록으로</button></div>;
  if (!doc) return <div className="ed-empty"><p>{d.status === 'offline' ? '불러오지 못했어요. 잠시 뒤 새로고침해 주세요.' : '불러오는 중…'}</p></div>;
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
      <div className={`ed-body pp-body${showCode ? '' : ' wide'}${tray ? ' trayed' : ''}`}>
        {showCode && <CodePane code={code} picked={pick} />}
        <section className="ed-mid" aria-label="파이프라인 그림">
          <div className="ed-canvas">
            <ReactFlowProvider><PipeCanvas doc={doc} at={at} counts={run?.at} picked={pick} onPick={setPick} onMove={move} onLink={link} look={look} centerRef={centerRef} /></ReactFlowProvider>
            {!doc.nodes.length && <div className="ed-blank"><p>어디서 가져올지부터 놓아 주세요.</p><button className="ed-main" onClick={() => add('table')}>+ DB 표 읽기</button><button onClick={() => edit(x => ({ ...P.sample(x.schedule.start), schedule: x.schedule }))}>예시 넣어 보기: 날짜별 매출</button></div>}
            {d.notice && <p key={d.notice.at} className={`ed-toast${d.notice.bad ? ' bad' : ''}`} role={d.notice.bad ? 'alert' : 'status'}>{d.notice.text}<button onClick={() => say('')} aria-label="닫기">×</button></p>}
          </div>
        </section>
        {tray && doc.nodes.length > 0 && <RunTray doc={doc} at={at} node={node} run={run} raw={raw} sources={read.sources} bad={read.bad} day={day} edited={!!doc.sample} onPick={setPick} onClose={() => openTray(false)}
          onDay={d2 => setSample(() => ({ day: d2 }), 'day')} onRows={(key, rows) => setSample(old => ({ tables: { ...old?.tables, [key]: rows } }), `rows:${key}`)} onReset={() => edit(x => Object.fromEntries(Object.entries(x).filter(([k]) => k !== 'sample')))} />}
        <aside className="ed-right">
          {node ? <StepPane key={node.id} node={node} risky={P.wipesPast(doc, node.id)} info={at[node.id]} input={Object.fromEntries(Object.entries(at[node.id].from).map(([p, f]) => [p, at[f]?.cols || []]))}
            before={Object.entries(at[node.id].from).map(([port, f]) => ({ port, id: f, name: nameOf(doc.nodes.find(n => n.id === f)) }))}
            onConf={c => edit(x => P.setConf(x, node.id, c), `conf:${node.id}`)} onName={name => edit(x => P.setNode(x, node.id, { name }), `name:${node.id}`)} onCut={port => edit(x => P.cut(x, node.id, port))} onPick={setPick}
            onDrop={() => { edit(x => P.dropNode(x, node.id)); setPick(''); say('상자를 지웠어요. 되돌리기로 살릴 수 있어요.'); }} /> : (
            <div className="ed-side pp-side">
              <h2>언제 돌릴까</h2>
              <select value={s.every} aria-label="언제 돌릴까" onChange={ev => setS({ every: ev.target.value })}><option value="day">매일</option><option value="week">매주 월요일</option><option value="none">직접 돌릴 때만</option></select>
              {s.every !== 'none' && <input type="time" value={s.at} aria-label="시각" onChange={ev => ev.target.value && setS({ at: ev.target.value })} />}
              <p className="ed-hint">{s.every === 'none' ? '예약하지 않아요. Airflow 화면에서 직접 돌려요.' : s.every === 'week' ? '지난 7일을 하루씩 처리해요.' : '어제 하루치를 처리해요. 실패하면 5분 뒤에 세 번까지 다시 해요.'}</p>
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
