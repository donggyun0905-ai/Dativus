import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ReactFlowProvider } from '@xyflow/react';
import ErdCanvas from '../components/erd/ErdCanvas';
import SqlPane from '../components/erd/SqlPane';
import Inspector from '../components/erd/Inspector';
import ReviewPane from '../components/erd/ReviewPane';
import { useErdDoc } from '../hooks/useErdDoc';
import { issueKey, useErdReview } from '../hooks/useErdReview';
import { stageMarks } from '../utils/flowMarks';
import { ISSUE_COLOR } from '../utils/issueColor';
import * as ddl from '../utils/ddlEdit';
import { dialectOf } from '../utils/ddlRead';
import { arrange, spotKey } from '../utils/erdPlace';
import './erdEditor.css';

const SAVED = { saved: '저장됨', dirty: '저장 대기', saving: '저장 중…', offline: '저장 못 함', conflict: '다른 창에서 고침', missing: '없는 ERD' };
const free = (names, base) => { const has = new Set(names.map(n => n.toLowerCase())); let n = base; for (let i = 2; has.has(n); i++) n = `${base}${i}`; return n; };

export default function ErdEditorPage() {
  const { id } = useParams(), navigate = useNavigate();
  const e = useErdDoc(id);
  const [picked, setPicked] = useState({ table: '', column: '', relation: '' });
  const [fitKey, setFitKey] = useState(0);
  const [showSql, setShowSql] = useState(true);
  const [look, setLook] = useState(null);
  const [tab, setTab] = useState('edit');
  const { edit, say, model, sql, undo, redo, moveTo } = e;
  const dialect = useMemo(() => dialectOf(sql), [sql]);

  const pick = useCallback((table, column = '', relation = '') => { setPicked({ table, column, relation }); if (table || relation) setTab('edit'); }, []);

  const review = useErdReview(e.ready ? sql : undefined, e.errors.length > 0);
  const [open, skipped] = useMemo(() => {
    const names = new Set(model?.tables.map(t => t.name)), here = review.items.filter(f => names.has(f.table)), gone = new Set(e.ignored);
    return [here.filter(f => !gone.has(issueKey(f))), here.filter(f => gone.has(issueKey(f)))];
  }, [review.items, model, e.ignored]);
  const marks = useMemo(() => Object.fromEntries(Object.entries(stageMarks(open.map(f => ({ stage: f.table, level: f.level })))).map(([t, m]) => [t, { ...m, color: ISSUE_COLOR[m.level] }])), [open]);
  const goTo = (table, column = '') => { setPicked({ table, column, relation: '' }); setLook({ table }); };
  const fix = (f) => {
    const out = edit(s => ddl.applyActs(s, f.acts));
    if (out) { goTo(f.table, f.column); say(out.note || `고쳤어요: ${f.doing.replaceAll('`', '')}. 마음에 안 들면 되돌리기를 누르세요.`); }
  };
  // 지워지거나 이름이 바뀐 것을 고른 채로 있지 않게
  const real = useMemo(() => {
    const t = model?.tables.find(x => x.name === picked.table);
    return { table: t ? t.name : '', column: t?.columns.some(c => c.name === picked.column) ? picked.column : '', relation: model?.relations.some(r => r.id === picked.relation) ? picked.relation : '' };
  }, [model, picked]);

  useEffect(() => {
    const key = (ev) => {
      if (!(ev.ctrlKey || ev.metaKey) || ev.target.closest('input, textarea, .cm-editor')) return;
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
    renameTable: (t, v) => { const out = edit(s => ddl.renameTable(s, t, v), spots => { const { [spotKey(t)]: at, ...rest } = spots; return { ...rest, [spotKey(v.trim())]: at }; }); if (out) pick(v.trim()); return out; },
    addColumn,
    dropColumn: (t, c) => { if (edit(s => ddl.dropColumn(s, t, c))) { pick(t); say(`${t}의 ${c} 칸을 지웠어요. 되돌리기로 살릴 수 있어요.`); } },
    dropTable: (t) => { const out = edit(s => ddl.dropTable(s, t)); if (out) { pick(''); say(out.note || `${t} 표를 지웠어요. 되돌리기로 살릴 수 있어요.`); } },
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

  if (e.status === 'missing') return <div className="ed-empty"><p>없는 ERD예요. 지워졌거나 다른 사람의 것이에요.</p><button onClick={() => navigate('/erd')}>내 ERD 목록으로</button></div>;
  if (!e.ready) return <div className="ed-empty"><p>{e.status === 'offline' ? '불러오지 못했어요. 잠시 뒤 새로고침해 주세요.' : '불러오는 중…'}</p></div>;

  return (
    <div className="ed-page">
      <header className="ed-top">
        <button onClick={() => navigate('/erd')} aria-label="내 ERD 목록">←</button>
        <input className="ed-name" value={e.title} maxLength={80} aria-label="ERD 이름" onChange={ev => e.setTitle(ev.target.value)} />
        <button className="ed-main" onClick={addTable}>+ 표</button>
        <button onClick={undo} disabled={!e.canUndo} title="Ctrl+Z">되돌리기</button>
        <button onClick={redo} disabled={!e.canRedo} title="Ctrl+Y">다시</button>
        <button onClick={() => { moveTo(Object.fromEntries(Object.entries(arrange(model)).map(([n, p]) => [spotKey(n), p]))); setFitKey(k => k + 1); }}>자리 정리</button>
        <button onClick={() => setShowSql(v => !v)} aria-pressed={showSql}>SQL {showSql ? '숨기기' : '보기'}</button>
        <button onClick={copy}>SQL 복사</button>
        <span className={`ed-status ${e.status}`} role="status">{SAVED[e.status]}{e.status === 'offline' && <button onClick={e.retry}>다시 저장</button>}</span>
      </header>
      {e.status === 'conflict' && <p className="ed-bar bad" role="alert">다른 창에서 이 ERD를 먼저 고쳤어요. <button onClick={() => e.settle(false)}>그쪽 것 불러오기</button><button onClick={() => e.settle(true)}>지금 이 화면 것으로 저장</button></p>}
      <div className={`ed-body${showSql ? '' : ' wide'}`}>
        {showSql && (
          <section className="ed-left" aria-label="SQL">
            <SqlPane value={sql} dialect={dialect} mark={mark} onChange={e.setSql} onCursor={onCursor} onUndo={undo} onRedo={redo} />
            {e.errors.length > 0 && <p className="ed-bar bad" role="status">{e.errors[0]}. 마저 쓰면 그림이 따라와요.</p>}
          </section>
        )}
        <section className="ed-mid" aria-label="ERD 그림">
          <ReactFlowProvider>
            <ErdCanvas model={model} spots={e.spots} picked={real} onPick={pick} onAdd={addColumn} onLink={link} fitKey={fitKey} look={look} marks={marks}
              onMove={m => moveTo(Object.fromEntries(Object.entries(m).map(([n, p]) => [spotKey(n), p])))} />
          </ReactFlowProvider>
          {!model.tables.length && <div className="ed-blank"><p>아직 표가 없어요.</p><button className="ed-main" onClick={addTable}>+ 첫 표 만들기</button></div>}
          {e.notice && <p key={e.notice.at} className={`ed-toast${e.notice.bad ? ' bad' : ''}`} role={e.notice.bad ? 'alert' : 'status'}>{e.notice.text}<button onClick={() => say('')} aria-label="닫기">×</button></p>}
        </section>
        <aside className="ed-right">
          <div className="ed-tabs" role="tablist">
            <button role="tab" aria-selected={tab === 'edit'} onClick={() => setTab('edit')}>고치기</button>
            <button role="tab" aria-selected={tab === 'review'} onClick={() => setTab('review')}>점검 {open.length > 0 && <b>{open.length}</b>}{review.checking && <span className="ed-wait" aria-label="점검 중" />}</button>
          </div>
          {tab === 'review' ? <ReviewPane review={review} open={open} skipped={skipped} broken={e.errors.length > 0} empty={!model?.tables.length} onLook={goTo} onFix={fix}
            onIgnore={(f, on) => e.setIgnored(old => (on ? [...new Set([...old, issueKey(f)])].slice(-300) : old.filter(k => k !== issueKey(f))))} /> : <Inspector model={model} picked={real} dialect={dialect} ops={ops} onPick={pick} onLook={t => { pick(t); setLook({ table: t }); }} />}</aside>
      </div>
    </div>
  );
}
