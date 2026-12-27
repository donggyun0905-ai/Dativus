import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ReactFlowProvider } from '@xyflow/react';
import ErdCanvas from '../components/erd/ErdCanvas';
import SqlPane from '../components/erd/SqlPane';
import Inspector from '../components/erd/Inspector';
import HistoryPane from '../components/erd/HistoryPane';
import ReviewPane from '../components/erd/ReviewPane';
import ExportMenu from '../components/erd/ExportMenu';
import FindBox from '../components/erd/FindBox';
import TidyPane from '../components/erd/TidyPane';
import SayPane from '../components/erd/SayPane';
import { useErdDoc } from '../hooks/useErdDoc';
import { issueKey, useErdReview } from '../hooks/useErdReview';
import { useErdSay } from '../hooks/useErdSay';
import { stageMarks } from '../utils/flowMarks';
import { ISSUE_COLOR } from '../utils/issueColor';
import * as ddl from '../utils/ddlEdit';
import { dialectOf } from '../utils/ddlRead';
import { arrange, spotKey } from '../utils/erdPlace';
import * as T from '../utils/erdTidy';
import './erdEditor.css';

const SAVED = { saved: '저장됨', dirty: '저장 대기', saving: '저장 중…', offline: '저장 못 함', conflict: '다른 창에서 고침', missing: '없는 ERD' };
const free = (names, base) => { const has = new Set(names.map(n => n.toLowerCase())); let n = base; for (let i = 2; has.has(n); i++) n = `${base}${i}`; return n; };

const NOBODY = {}, noop = () => {}, NOTES = 'erd-notes';
const readNotes = () => { try { return localStorage.getItem(NOTES) !== 'off'; } catch { return true; } };

export default function ErdEditorPage() {
  const { id } = useParams(), navigate = useNavigate();
  const [notes, setNotes] = useState(readNotes);
  const e = useErdDoc(id, notes);
  const [picked, setPicked] = useState({ table: '', column: '', relation: '' });
  const [fitKey, setFitKey] = useState(0);
  const [showSql, setShowSql] = useState(true);
  const [look, setLook] = useState(null);
  const [tab, setTab] = useState('edit');
  const [words, setWords] = useState('');
  const [chosen, setChosen] = useState([]), [choose, setChoose] = useState(null), [groupId, setGroupId] = useState(''), [newMemo, setNewMemo] = useState('');
  const centerRef = useRef(null);
  const { edit, say, model, sql, undo, redo, moveTo, extra, setExtra } = e;
  const dialect = useMemo(() => dialectOf(sql), [sql]);

  const pick = useCallback((table, column = '', relation = '') => { setPicked({ table, column, relation }); setGroupId(''); if (table || relation) setTab('edit'); }, []);

  const review = useErdReview(e.ready ? sql : undefined, e.errors.length > 0);
  const [open, skipped] = useMemo(() => {
    const names = new Set(model?.tables.map(t => t.name)), here = review.items.filter(f => names.has(f.table)), gone = new Set(e.ignored);
    return [here.filter(f => !gone.has(issueKey(f))), here.filter(f => gone.has(issueKey(f)))];
  }, [review.items, model, e.ignored]);
  const marks = useMemo(() => Object.fromEntries(Object.entries(stageMarks(open.map(f => ({ stage: f.table, level: f.level })))).map(([t, m]) => [t, { ...m, color: ISSUE_COLOR[m.level] }])), [open]);
  // ── 말로 고치기 ──
  const talk = useErdSay({ sql, model, spots: e.spots, notes, say }), { trial, view } = talk;
  const after = useErdReview(trial?.sql, !trial);
  const worries = useMemo(() => {
    if (!trial || after.checking) return [];
    const had = new Set(review.items.map(issueKey));
    return after.items.filter(f => !had.has(issueKey(f)));
  }, [trial, after.checking, after.items, review.items]);
  const ask = async (ev) => {
    ev.preventDefault();
    if (!words.trim() || talk.asking) return;
    if (e.errors.length) { say('SQL이 덜 쓰여 있어요. 왼쪽 SQL을 먼저 마저 고쳐 주세요.', true); return; }
    if (await talk.ask(words.trim(), real.table)) setLook({});
  };
  useEffect(() => { const t = view && Object.keys(view.fresh)[0]; if (t) setLook({ table: t }); }, [view]);
  const apply = () => {
    const out = edit(s => ddl.applyActs(s, trial.acts), () => view.moved, trial.acts.filter(a => a.op === 'renameTable').map(a => [a.table, a.name]));
    if (!out) return;
    talk.drop();
    setWords('');
    const t = Object.keys(view.fresh)[0];
    if (t) setPicked({ table: t, column: '', relation: '' });
    say(out.note || '적용했어요. 마음에 안 들면 되돌리기를 누르세요.');
  };
  const goTo = (table, column = '') => { setPicked({ table, column, relation: '' }); setLook({ table }); };
  const fix = (f) => {
    const out = edit(s => ddl.applyActs(s, f.acts));
    if (out) { goTo(f.table, f.column); say(out.note || `고쳤어요: ${f.doing.replaceAll('`', '')}. 마음에 안 들면 되돌리기를 누르세요.`); }
  };
  // ── 정리: 묶음, 메모, 찾기 ──
  const group = extra?.groups.find(g => g.id === groupId);
  const showGroup = (g) => { setPicked({ table: '', column: '', relation: '' }); setTab('edit'); setGroupId(g); };
  const openGroup = (g) => { const names = T.tablesIn(extra, g, model); showGroup(g); setChoose({ names, show: true }); };
  const makeGroup = (names) => {
    if (extra.groups.length >= T.MAX_GROUPS) { say(`묶음은 ${T.MAX_GROUPS}개까지 만들 수 있어요.`, true); return; }
    const made = T.addGroup(extra, names);
    setExtra(() => made.extra);
    showGroup(made.id);
    setChoose({ names });
  };
  const tidyOps = {
    make: makeGroup, put: (names, g) => { setExtra(x => T.putIn(x, names, g)); if (g) { showGroup(g); setChoose({ names: [...new Set([...T.tablesIn(extra, g, model), ...names])] }); } },
    group: (change) => setExtra(x => T.setGroup(x, groupId, change)),
    drop: () => { setExtra(x => T.dropGroup(x, groupId)); setGroupId(''); setChoose({ names: [] }); say('묶음을 없앴어요. 표는 그대로예요.'); },
    align: (names, how) => moveTo(Object.fromEntries(Object.entries(T.align(model.tables.filter(t => names.includes(t.name)), e.spots, how, notes, model.tables.filter(t => !names.includes(t.name)))).map(([n, p]) => [spotKey(n), p]))),
    look: (n) => { setChoose({ names: [n] }); goTo(n); setGroupId(''); setTab('edit'); },
  };
  const addMemo = () => {
    if (extra.memos.length >= T.MAX_MEMOS) { say(`메모는 ${T.MAX_MEMOS}개까지 붙일 수 있어요.`, true); return; }
    const made = T.addMemo(extra, centerRef.current());
    setExtra(() => made.extra);
    setNewMemo(made.id);
  };
  const memo = useMemo(() => ({ fresh: newMemo, onSave: (m, change) => setExtra(x => T.setMemo(x, m, change)), onDrop: (m) => { setExtra(x => T.dropMemo(x, m)); say('메모를 지웠어요. 되돌리기로 살릴 수 있어요.'); } }), [newMemo, setExtra, say]);
  const toggleNotes = () => setNotes(v => { try { localStorage.setItem(NOTES, v ? 'off' : 'on'); } catch { /* 기억 못 해도 된다 */ } return !v; });
  const found = (r) => {
    if (r.kind === 'group') openGroup(r.id);
    else if (r.kind === 'memo') setLook({ memo: r.id });
    else { setChoose({ names: [r.table] }); setGroupId(''); setTab('edit'); goTo(r.table, r.column); }
  };
  // 지워지거나 이름이 바뀐 것을 고른 채로 있지 않게
  const real = useMemo(() => {
    const t = model?.tables.find(x => x.name === picked.table);
    return { table: t ? t.name : '', column: t?.columns.some(c => c.name === picked.column) ? picked.column : '', relation: model?.relations.some(r => r.id === picked.relation) ? picked.relation : '' };
  }, [model, picked]);

  useEffect(() => {
    const key = (ev) => {
      if (ev.key === 'Escape' && (trial || talk.asking)) { talk.drop(); return; }
      if (trial || !(ev.ctrlKey || ev.metaKey) || ev.target.closest('input, textarea, .cm-editor')) return;
      const k = ev.key.toLowerCase();
      if (k === 'z') { ev.preventDefault(); (ev.shiftKey ? redo : undo)(); }
      if (k === 'y') { ev.preventDefault(); redo(); }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  const addColumn = useCallback((table) => {
    const name = free(model.tables.find(t => t.name === table).columns.map(c => c.name), 'new_column');
    if (edit(s => ddl.addColumn(s, table, name, 'VARCHAR(100)'))) pick(table, name);
  }, [edit, model, pick]);

  const ops = {
    sql: () => sql,
    run: (fn) => edit(() => fn(ddl)),
    edit: (fn) => edit(s => fn(s, ddl)),
    renameColumn: (t, c, v) => { const out = edit(s => ddl.renameColumn(s, t, c, v)); if (out) pick(t, v.trim()); return out; },
    renameTable: (t, v) => { const out = edit(s => ddl.renameTable(s, t, v), spots => { const { [spotKey(t)]: at, ...rest } = spots; return { ...rest, [spotKey(v.trim())]: at }; }, [[t, v.trim()]]); if (out) pick(v.trim()); return out; },
    addColumn,
    dropColumn: (t, c) => { if (edit(s => ddl.dropColumn(s, t, c))) { pick(t); say(`${t}의 ${c} 칸을 지웠어요. 되돌리기로 살릴 수 있어요.`); } },
    dropTable: (t) => { const out = edit(s => ddl.dropTable(s, t)); if (out) { pick(''); say(out.note || `${t} 표를 지웠어요. 되돌리기로 살릴 수 있어요.`); } },
    newGroup: (names) => makeGroup(names),
    putIn: (names, g) => setExtra(x => T.putIn(x, names, g)),
    dropRelation: (r) => { if (edit(s => ddl.dropRelation(s, r))) pick(''); },
  };

  /** 점을 끌어 이었을 때. 기본 키에서 끌었으면 놓은 쪽이 가리키는 쪽이다 */
  const link = useCallback((a, b) => {
    const isKey = (x) => model.tables.find(t => t.name === x.table)?.columns.some(c => c.name === x.column && c.pk);
    const flip = a.table !== b.table && isKey(a) && !isKey(a.table === b.table ? a : { table: a.table, column: '' });
    const [child, parent] = flip ? [{ table: b.table, column: isKey(b) ? '' : b.column }, a] : [{ table: a.table, column: isKey(a) ? '' : a.column }, b];
    const out = edit(s => ddl.addRelation(s, child.table, child.column || null, parent.table));
    if (!out) return;
    pick(child.table, out.column);
    say(child.column ? `${child.table}의 ${out.column} 칸이 ${parent.table}를 가리켜요. ${out.note || ''}` : `${child.table}에 ${out.column} 칸을 만들어 ${parent.table}와 이었어요.`);
  }, [edit, model, pick, say]);

  const addTable = () => {
    const name = free(model.tables.map(t => t.name), 'new_table');
    if (edit(s => ddl.addTable(s, name))) pick(name);
  };
  const copy = async () => { try { await navigator.clipboard.writeText(sql); say('SQL을 복사했어요.'); } catch { say('복사하지 못했어요. SQL 칸에서 직접 골라 복사해 주세요.', true); } };
  const onCursor = useCallback((pos) => { const t = model?.tables.find(x => pos >= x.s && pos <= x.e); if (t) setPicked(p => (p.table === t.name ? p : { table: t.name, column: '', relation: '' })); }, [model]);
  const now = model?.tables.find(t => t.name === real.table);
  const mark = useMemo(() => (now && !e.errors.length ? { s: now.s, e: now.e } : null), [now, e.errors.length]);

  const freshMark = useMemo(() => { const t = view?.model.tables.find(x => view.fresh[x.name]); return t ? { s: t.s, e: t.e } : null; }, [view]);

  if (e.status === 'missing') return <div className="ed-empty"><p>없는 ERD예요. 지워졌거나 다른 사람의 것이에요.</p><button onClick={() => navigate('/erd')}>내 ERD 목록으로</button></div>;
  if (!e.ready) return <div className="ed-empty"><p>{e.status === 'offline' ? '불러오지 못했어요. 잠시 뒤 새로고침해 주세요.' : '불러오는 중…'}</p></div>;

  return (
    <div className="ed-page">
      <header className="ed-top">
        <button onClick={() => navigate('/erd')} aria-label="내 ERD 목록">←</button>
        <input className="ed-name" value={e.title} maxLength={80} aria-label="ERD 이름" onChange={ev => e.setTitle(ev.target.value)} />
        <button className="ed-main" onClick={addTable} disabled={!!trial}>+ 표</button>
        <button onClick={addMemo} disabled={!!trial}>+ 메모</button>
        <button onClick={undo} disabled={!e.canUndo || !!trial} title="Ctrl+Z">되돌리기</button>
        <button onClick={redo} disabled={!e.canRedo || !!trial} title="Ctrl+Y">다시</button>
        <button disabled={!!trial} onClick={() => { moveTo(Object.fromEntries(Object.entries(arrange(model, notes)).map(([n, p]) => [spotKey(n), p]))); setFitKey(k => k + 1); }}>자리 정리</button>
        <button onClick={() => setShowSql(v => !v)} aria-pressed={showSql}>SQL {showSql ? '숨기기' : '보기'}</button>
        <ExportMenu title={e.title} sql={sql} model={model} spots={e.spots} extra={extra} notes={notes} broken={e.errors.length > 0} disabled={!!trial} onCopy={copy} say={say} />
        <button onClick={() => navigate(`/link?erd=${id}`)} disabled={!!trial || e.status !== 'saved'} title="이 ERD에서 나온 것들을 함께 보기">이어 보기</button>
        <FindBox model={model} extra={extra} disabled={!!trial} onGo={found} />
        <span className={`ed-status ${e.status}`} role="status">{SAVED[e.status]}{e.status === 'offline' && <button onClick={e.retry}>다시 저장</button>}</span>
      </header>
      {e.status === 'conflict' && <p className="ed-bar bad" role="alert">다른 창에서 이 ERD를 먼저 고쳤어요. <button onClick={() => e.settle(false)}>그쪽 것 불러오기</button><button onClick={() => e.settle(true)}>지금 이 화면 것으로 저장</button></p>}
      <div className={`ed-body${showSql ? '' : ' wide'}`}>
        {showSql && (
          <section className="ed-left" aria-label="SQL">
            <SqlPane value={trial ? trial.sql : sql} locked={!!trial} dialect={dialect} mark={trial ? freshMark : mark} onChange={e.setSql} onCursor={onCursor} onUndo={undo} onRedo={redo} />
            {e.errors.length > 0 && <p className="ed-bar bad" role="status">{e.errors[0]}. 마저 쓰면 그림이 따라와요.</p>}
          </section>
        )}
        <section className="ed-mid" aria-label="ERD 그림">
          <form className="ed-talk" onSubmit={ask}>
            <input value={words} maxLength={500} disabled={!!trial} onChange={ev => setWords(ev.target.value)} aria-label="말로 고치기"
              placeholder={real.table ? `말로 고치기 — 예: ${real.table}에 메모 칸 추가해줘` : '말로 고치기 — 예: 리뷰 표 추가해줘. 별점이랑 내용이 있어야 해'} />
            {talk.asking ? <button key="stop" type="button" onClick={talk.drop}>그만</button> : <button key="ask" className="ed-main" disabled={!words.trim() || !!trial}>미리 보기</button>}
          </form>
          {talk.asking && <p className="ed-thinking" role="status"><span className="ed-wait" />알아듣는 중이에요. 새 이름을 지어야 하면 10초쯤 걸려요.</p>}
          <div className="ed-canvas">
          <ReactFlowProvider>
            <ErdCanvas model={view ? view.model : model} spots={view ? view.spots : e.spots} picked={trial ? NOBODY : real} onPick={trial ? noop : pick} onAdd={trial ? null : addColumn} onLink={trial ? noop : link} fitKey={fitKey} look={look} marks={trial ? NOBODY : marks} fresh={view?.fresh}
              extra={extra} notes={notes} onNotes={toggleNotes} chosen={chosen} onChoose={setChosen} choose={choose} memo={memo} centerRef={centerRef} groupId={groupId} onGroup={openGroup}
              onMove={(m, memos) => moveTo(Object.fromEntries(Object.entries(m).map(([n, p]) => [spotKey(n), p])), memos)} />
          </ReactFlowProvider>
          {!model.tables.length && !extra.memos.length && !trial && <div className="ed-blank"><p>아직 표가 없어요.</p><button className="ed-main" onClick={addTable}>+ 첫 표 만들기</button></div>}
          {e.notice && <p key={e.notice.at} className={`ed-toast${e.notice.bad ? ' bad' : ''}`} role={e.notice.bad ? 'alert' : 'status'}>{e.notice.text}<button onClick={() => say('')} aria-label="닫기">×</button></p>}
          </div>
        </section>
        <aside className="ed-right">
          {trial ? <SayPane trial={trial} worries={worries} checking={after.checking} onApply={apply} onDrop={talk.drop} /> : <>
          <div className="ed-tabs" role="tablist">
            <button role="tab" aria-selected={tab === 'edit'} onClick={() => setTab('edit')}>고치기</button>
            <button role="tab" aria-selected={tab === 'review'} onClick={() => setTab('review')}>점검 {open.length > 0 && <b>{open.length}</b>}{review.checking && <span className="ed-wait" aria-label="점검 중" />}</button>
            <button role="tab" aria-selected={tab === 'past'} onClick={() => setTab('past')}>기록</button>
          </div>
          {tab === 'past' ? <HistoryPane id={id} sql={sql} status={e.status} onRestore={(v) => { e.restore(v); say('옛 모습으로 되돌렸어요. 마음에 안 들면 되돌리기를 누르세요.'); }} /> : tab === 'review' ? <ReviewPane review={review} open={open} skipped={skipped} broken={e.errors.length > 0} empty={!model?.tables.length} onLook={goTo} onFix={fix}
            onIgnore={(f, on) => e.setIgnored(old => (on ? [...new Set([...old, issueKey(f)])].slice(-300) : old.filter(k => k !== issueKey(f))))} /> : group || chosen.length > 1 ? <TidyPane key={groupId} group={group} names={group ? T.tablesIn(extra, group.id, model) : chosen.filter(n => model.tables.some(t => t.name === n))} extra={extra} on={tidyOps} /> : <Inspector model={model} picked={real} dialect={dialect} extra={extra} ops={ops} onPick={pick} onLook={t => { pick(t); setLook({ table: t }); }} />}</>}</aside>
      </div>
    </div>
  );
}
