import { useMemo, useState } from 'react';
import { keepVersion, saveErd } from '../../api/erdDocs';
import { saveBoard } from '../../api/boardDocs';
import { savePlan } from '../../api/dqPlan';
import { savePipe } from '../../api/pipeDocs';
import { readWorld } from '../../hooks/useWorld';
import { readDdl } from '../../utils/ddlRead';
import { isMove, safeSteps, whatIf } from '../../utils/link';
import { renamed, tidy } from '../../utils/erdTidy';
import { spotKey } from '../../utils/erdPlace';
import Code from '../quality/Code';

const HOW = { rename: '칸 이름 바꾸기', drop: '칸 지우기', type: '칸의 종류 바꾸기', renameTable: '표 이름 바꾸기', dropTable: '표 지우기' }, TYPES = ['BIGINT', 'INT', 'NUMERIC(12,2)', 'TEXT', 'BOOLEAN', 'DATE', 'TIMESTAMP'], TOOL = { pipe: '파이프라인', quality: '데이터 지킴이', board: '대시보드', mart: '분석용 표', stream: '실시간', big: 'ClickHouse' };

function Items({ list }) { return <ul className="ln-items">{list.map((x, i) => <li key={i}><i className={x.level === '위험' ? 'warn' : ''}>{x.level}</i><span><b>{x.card}</b> {x.what}</span></li>)}</ul>; }

export default function Change({ world, onOpen, onDone, onSaid }) {
  const tables = useMemo(() => readDdl(world.sql).tables.map(t => ({ name: t.name, cols: t.columns.map(c => c.col.name) })), [world.sql]);
  const [kind, setKind] = useState('rename'), [table, setTable] = useState(''), [column, setColumn] = useState(''), [to, setTo] = useState(''), [type, setType] = useState(TYPES[2]), [asked, setAsked] = useState(null), [busy, setBusy] = useState(false), [report, setReport] = useState(null);
  const t = tables.find(x => x.name === table) || tables[0], col = t?.cols.includes(column) ? column : t?.cols.at(-1), whole = kind === 'renameTable' || kind === 'dropTable', named = kind === 'rename' || kind === 'renameTable';
  const c = { kind, table: t?.name, ...(whole ? {} : { column: col }), ...(named ? { to: to.trim() } : kind === 'type' ? { to: type } : {}) }, key = JSON.stringify(c), ready = !named || !!to.trim();
  const got = useMemo(() => { if (!asked) return null; const change = JSON.parse(asked); try { return { change, steps: safeSteps(world.sql, change), ...whatIf(world, change) }; } catch (e) { return { change, error: e.message }; } }, [asked, world]);
  const fresh = got && asked === key, set = (fn) => (v) => { fn(v); setReport(null); };
  const apply = async () => {
    setBusy(true); setReport(null); const done = [], failed = [];
    try {
      const now = await readWorld(world.id), r = whatIf(now, got.change), before = JSON.stringify([got.sql, got.next]);      // 보는 동안 다른 창에서 고쳤을 수 있다
      if (JSON.stringify([r.sql, r.next]) !== before) { onSaid('보는 동안 다른 창에서 고친 것이 있어서 멈췄어요. 새로 읽었으니 다시 확인해 주세요.'); onDone(); return; }
      await keepVersion(world.id, `${got.change.column || got.change.table} 이름 바꾸기 전`);
      const e = now.erd, a = got.change.table, b = got.change.to, layout = e.layout || {}, spot = got.change.kind === 'renameTable' && layout[spotKey(a)] ? Object.fromEntries(Object.entries(layout).map(([k, v]) => [k === spotKey(a) ? spotKey(b) : k, v])) : layout;
      await saveErd(world.id, { title: e.title, sql: r.sql, layout: spot, ignored: e.ignored || [], extra: got.change.kind === 'renameTable' ? renamed(tidy(e.extra), a, b) : tidy(e.extra), version: e.version }); done.push('ERD');
      const jobs = [...r.next.pipes.map(p => [`파이프라인 “${p.title}”`, () => savePipe(p.id, { title: p.title, doc: p.doc, version: p.version })]), ...(r.next.plan ? [['데이터 지킴이', () => savePlan(world.id, r.next.plan)]] : []), ...r.next.boards.map(b2 => [`대시보드 “${b2.title}”`, () => saveBoard(b2.id, { title: b2.title, source: b2.source, doc: b2.doc })])];
      for (const [name, go] of jobs) { try { await go(); done.push(name); } catch { try { await go(); done.push(name); } catch (x) { failed.push(`${name}: ${x.message}`); } } }
      setReport({ done, failed }); setAsked(null); setTo(''); onDone();
    } catch (e) { onSaid(e.status === 409 ? '다른 창에서 이 ERD를 먼저 고쳐서 아무것도 바꾸지 않았어요. 새로 읽었어요.' : `바꾸지 못했어요. ${e.message}`); if (done.length) setReport({ done, failed: ['나머지는 바꾸지 못했어요'] }); onDone(); } finally { setBusy(false); }
  };
  if (!t) return null; const left = got?.broken?.flatMap(b => b.left) || [], fixable = got?.broken?.length - got?.broken?.filter(b => b.left.length).length;
  return (
    <>
      <form className="mart-ask ln-form" onSubmit={e => { e.preventDefault(); if (ready) { setAsked(key); setReport(null); } }}>
        <label>무엇을 <select value={kind} onChange={e => set(setKind)(e.target.value)}>{Object.entries(HOW).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label>표 <select value={t.name} onChange={e => set(setTable)(e.target.value)}>{tables.map(x => <option key={x.name}>{x.name}</option>)}</select></label>
        {!whole && <label>칸 <select value={col} onChange={e => set(setColumn)(e.target.value)}>{t.cols.map(x => <option key={x}>{x}</option>)}</select></label>}
        {named && <label>새 이름 <input value={to} maxLength={60} onChange={e => set(setTo)(e.target.value)} /></label>}
        {kind === 'type' && <label>새 종류 <select value={type} onChange={e => set(setType)(e.target.value)}>{TYPES.map(x => <option key={x}>{x}</option>)}</select></label>}
        <button className="ed-main" disabled={!ready || busy}>미리 보기</button>
      </form>
      {report && <div className={`gym-verdict ${report.failed.length ? 'no' : 'ok'}`} role="status"><b>{report.failed.length ? '일부만 바꿨어요' : '함께 바꿨어요'}</b><p>{report.done.join(', ')}</p>{report.failed.map(x => <p key={x}>{x}</p>)}<p>ERD는 편집 화면의 변경 기록에서 되돌릴 수 있어요. 진짜 DB와 받아 둔 코드는 바뀌지 않았어요.</p></div>}
      {!asked && !report && <p>아무것도 바꾸지 않고 먼저 보여 드려요. ERD를 바꿔 본 다음, 저장해 둔 파이프라인과 검사와 대시보드가 앞뒤로 어떻게 달라지는지 견줘요.</p>}
      {fresh && got.error && <p role="alert" className="dq-no">{got.error}</p>}
      {fresh && !got.error && <>
        <h2>{got.broken.length ? `저장해 둔 것 가운데 ${got.broken.length}개가 틀어져요` : '저장해 둔 것 가운데 틀어지는 것은 없어요'}</h2>
        {got.broken.map(b => <section key={b.tool + b.id} className="ln-hit"><header><em>{TOOL[b.tool]}</em><b>{b.title}</b><button onClick={() => onOpen(b.tool, b.id)}>열기</button></header><Items list={b.items} />{isMove(got.change) && (b.left.length ? <div className="ln-left"><p>함께 고쳐도 남는 것이에요. 직접 봐 주세요.</p><Items list={b.left} /></div> : <p className="ln-ok">함께 고치면 모두 풀려요.</p>)}</section>)}
        {isMove(got.change) && (world.id ? <div className="dq-row"><button className="ed-main" disabled={busy} onClick={apply}>{busy ? '바꾸는 중…' : got.broken.length ? `ERD와 함께 ${fixable === got.broken.length ? '모두' : '고칠 수 있는 만큼'} 고치기` : 'ERD에서 바꾸기'}</button>{left.length > 0 && <span>{left.length}곳은 직접 고쳐야 해요</span>}</div> : <p>연습용 가게는 바꿀 수 없어요. 내 ERD를 고르면 여기서 함께 고칠 수 있어요.</p>)}
        {!isMove(got.change) && got.broken.length > 0 && <p>지우거나 종류를 바꾸는 것은 무엇으로 대신할지 사람이 정해야 해서, 저절로 고치지 않아요. 위의 것을 먼저 고친 다음 ERD에서 바꾸세요.</p>}
        {got.code.length > 0 && <><h2>이미 받아 쓰는 코드가 있다면</h2><ul className="ln-code">{got.code.map(x => <li key={x.tool + x.title}><em>{TOOL[x.tool]}</em><b>{x.title}</b><p>{x.what}</p></li>)}</ul></>}
        <h2>쓰고 있는 DB에서 멈추지 않고 바꾸는 차례</h2><ol className="ln-steps">{got.steps.map(s => <li key={s.say}><p>{s.say}</p>{s.sql && <Code>{s.sql}</Code>}</li>)}</ol>
      </>}
    </>
  );
}
