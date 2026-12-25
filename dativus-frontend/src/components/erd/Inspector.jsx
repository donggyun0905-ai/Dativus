import { useState } from 'react';
import { groupOf } from '../../utils/erdTidy';

const TYPES = {
  postgres: [['BIGINT', '큰 정수 · 번호'], ['INT', '정수'], ['VARCHAR(100)', '짧은 글'], ['TEXT', '긴 글'], ['DECIMAL(12,2)', '돈'], ['BOOLEAN', '예·아니요'], ['TIMESTAMPTZ', '날짜와 시각'], ['DATE', '날짜'], ['UUID', '고유 번호'], ['JSONB', '정해지지 않은 모양']],
  mysql: [['BIGINT', '큰 정수 · 번호'], ['INT', '정수'], ['VARCHAR(100)', '짧은 글'], ['TEXT', '긴 글'], ['DECIMAL(12,2)', '돈'], ['BOOLEAN', '예·아니요'], ['DATETIME', '날짜와 시각'], ['DATE', '날짜'], ['JSON', '정해지지 않은 모양']],
};

/** 다 쓰고 Enter를 누르거나 다른 곳을 누르면 반영되는 칸. 안 되면 원래 값으로 돌아간다 */
function Field({ value, onSave, ...rest }) {
  const [text, setText] = useState(value), [seen, setSeen] = useState(value);
  if (seen !== value) { setSeen(value); setText(value); }
  const save = () => { if (text !== value && !onSave(text)) setText(value); };
  return <input {...rest} value={text} onChange={e => setText(e.target.value)} onBlur={save}
    onKeyDown={e => { if (e.nativeEvent.isComposing) return; if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setText(value); e.stopPropagation(); } }} />;
}

function Column({ table, column: c, open, first, last, ops, onPick }) {
  const set = (name, on) => ops.run(d => d[name](ops.sql(), table, c.name, on));
  return (
    <li className={open ? 'on' : ''}>
      <div className="ed-col">
        <Field value={c.name} aria-label="칸 이름" onFocus={() => onPick(table, c.name)} onSave={v => ops.renameColumn(table, c.name, v)} />
        <Field value={c.type} aria-label={`${c.name} 타입`} list="ed-types" onFocus={() => onPick(table, c.name)} onSave={v => ops.edit((s, d) => d.setType(s, table, c.name, v))} />
      </div>
      <div className="ed-flags">
        {[['키', c.pk, 'setPrimary', '행 하나를 가리키는 기본 키'], ['필수', c.notnull || c.pk, 'setNotNull', '비워 둘 수 없음 (NOT NULL)'], ['유일', c.unique, 'setUnique', '같은 값이 두 번 못 들어옴 (UNIQUE)']].map(([label, on, fn, title]) => (
          <button key={label} type="button" aria-pressed={!!on} title={title} disabled={fn === 'setNotNull' && c.pk} onClick={() => set(fn, !on)}>{label}</button>
        ))}
        <button type="button" className="ed-more" aria-expanded={open} onClick={() => onPick(table, open ? '' : c.name)}>{open ? '접기' : '더 보기'}</button>
      </div>
      {open && (
        <div className="ed-detail">
          <label>설명<Field value={c.note} placeholder="무엇을 담는 칸인지" onSave={v => ops.edit((s, d) => d.setNote(s, table, c.name, v))} /></label>
          <label>기본값<Field value={c.def} placeholder="예: 0, 'ready', now()" onSave={v => ops.edit((s, d) => d.setDefault(s, table, c.name, v))} /></label>
          <div className="ed-flags">
            <button type="button" disabled={first} onClick={() => ops.edit((s, d) => d.moveColumn(s, table, c.name, -1))}>위로</button>
            <button type="button" disabled={last} onClick={() => ops.edit((s, d) => d.moveColumn(s, table, c.name, 1))}>아래로</button>
            <button type="button" className="ed-del" onClick={() => ops.dropColumn(table, c.name)}>칸 지우기</button>
          </div>
        </div>
      )}
    </li>
  );
}

/** 오른쪽 칸: 고른 표나 관계를 고친다 */
export default function Inspector({ model, picked, dialect, extra, ops, onPick, onLook }) {
  const table = model.tables.find(t => t.name === picked.table), rel = model.relations.find(r => r.id === picked.relation);
  if (rel) {
    return (
      <div className="ed-side">
        <h2>관계</h2>
        <p><b>{rel.from}</b>의 <code>{rel.column}</code> 칸이 <b>{rel.to}</b>를 가리켜요.</p>
        <p className="ed-hint">{rel.to} 하나에 {rel.from} 여러 개가 달려요. 없는 {rel.to}는 적을 수 없게 DB가 막아 줘요.</p>
        <button type="button" className="ed-del" onClick={() => ops.dropRelation(rel.id)}>관계 끊기</button>
        <p className="ed-hint">끊어도 <code>{rel.column}</code> 칸은 남아요.</p>
      </div>
    );
  }
  if (!table) {
    return (
      <div className="ed-side">
        <h2>표를 골라 주세요</h2>
        <ul className="ed-tips">
          <li>그림에서 <b>표를 누르면</b> 여기서 칸을 고칠 수 있어요.</li>
          <li><b>표 머리를 끌면</b> 자리가 옮겨져요. <b>Shift</b>를 누르고 끌거나 누르면 여러 개를 함께 골라요.</li>
          <li>칸 양쪽의 <b>점을 다른 표로 끌면</b> 관계가 이어져요.</li>
          <li>왼쪽 <b>SQL을 고쳐도</b> 그림이 바로 따라와요.</li>
        </ul>
        {model.tables.length > 0 && <h3>표 {model.tables.length}개 · 관계 {model.relations.length}개</h3>}
        <ul className="ed-rels">{model.tables.map(t => <li key={t.name}><button type="button" onClick={() => onLook(t.name)}>{t.name} <small>{t.note || `${t.columns.length}칸`}</small></button></li>)}</ul>
      </div>
    );
  }
  const rels = model.relations.filter(r => r.from === table.name || r.to === table.name);
  return (
    <div className="ed-side">
      <label className="ed-title">표 이름<Field key={table.name} value={table.name} onSave={v => ops.renameTable(table.name, v)} /></label>
      <div className="ed-about">
        <label>설명<Field key={table.name} value={table.note} maxLength={200} placeholder="무엇을 담는 표인지" onSave={v => ops.edit((s, d) => d.setTableNote(s, table.name, v))} /></label>
        <label>묶음<select value={groupOf(extra, table.name)?.id || ''} onChange={e => (e.target.value === '+' ? ops.newGroup([table.name]) : ops.putIn([table.name], e.target.value))}>
          <option value="">없음</option>{extra.groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}<option value="+">+ 새 묶음</option>
        </select></label>
      </div>
      <datalist id="ed-types">{TYPES[dialect].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</datalist>
      <ul className="ed-cols">
        {table.columns.map((c, i) => <Column key={c.name} table={table.name} column={c} open={picked.column === c.name} first={!i} last={i === table.columns.length - 1} ops={ops} onPick={onPick} />)}
      </ul>
      <button type="button" className="ed-main" onClick={() => ops.addColumn(table.name)}>+ 칸 추가</button>
      {rels.length > 0 && (
        <>
          <h3>이어진 표</h3>
          <ul className="ed-rels">{rels.map(r => (
            <li key={r.id}><button type="button" onClick={() => onLook(r.from === table.name ? r.to : r.from)}>{r.from === table.name ? <><code>{r.column}</code> → {r.to}</> : <>{r.from}의 <code>{r.column}</code> → 여기</>}</button><button type="button" className="ed-cut" onClick={() => onPick('', '', r.id)}>관계 보기</button></li>
          ))}</ul>
        </>
      )}
      <button type="button" className="ed-del ed-drop" onClick={() => ops.dropTable(table.name)}>표 지우기</button>
    </div>
  );
}
