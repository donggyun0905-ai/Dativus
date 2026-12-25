import { useState } from 'react';
import { GROUP_COLORS, GROUP_NAMES } from '../../utils/erdTidy';

/** 묶음 하나를 고칠 때, 또는 표를 여럿 골랐을 때 오른쪽에 나오는 칸 */
export default function TidyPane({ group, names, extra, on }) {
  const [text, setText] = useState(group?.name ?? '');
  const save = () => { const v = text.trim(); if (v && v !== group.name) on.group({ name: v.slice(0, 40) }); else setText(group.name); };
  return (
    <div className="ed-side">
      {group ? (
        <>
          <label className="ed-title">묶음 이름<input value={text} maxLength={40} onChange={e => setText(e.target.value)} onBlur={save} onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur(); }} /></label>
          <div className="ed-swatch" role="group" aria-label="묶음 색">{GROUP_COLORS.map((c, i) => <button key={c} type="button" aria-label={GROUP_NAMES[i]} title={GROUP_NAMES[i]} aria-pressed={group.color === i} style={{ background: c }} onClick={() => on.group({ color: i })} />)}</div>
        </>
      ) : <h2>표 {names.length}개를 골랐어요</h2>}
      {names.length > 1 && <p className="ed-hint">고른 표 하나를 끌면 모두 함께 옮겨져요.</p>}
      {!group && (
        <>
          <button type="button" className="ed-main" onClick={() => on.make(names)}>새 묶음으로</button>
          {extra.groups.length > 0 && <div className="ed-into"><p>있는 묶음에 넣기</p>{extra.groups.map(g => <button key={g.id} type="button" onClick={() => on.put(names, g.id)}><i style={{ background: GROUP_COLORS[g.color] }} />{g.name}</button>)}</div>}
        </>
      )}
      {names.length > 1 && (
        <>
          <h3>줄 맞추기</h3>
          <div className="ed-flags">{[['column', '세로로 한 줄'], ['row', '가로로 한 줄'], ['left', '왼쪽 맞춤'], ['top', '위쪽 맞춤']].map(([k, l]) => <button key={k} type="button" onClick={() => on.align(names, k)}>{l}</button>)}</div>
        </>
      )}
      <h3>{group ? `이 묶음의 표 ${names.length}개` : '고른 표'}</h3>
      {!names.length && <p className="ed-hint">표를 누르고 오른쪽 “묶음”에서 이 묶음을 골라 넣으세요.</p>}
      <ul className="ed-rels">{names.map(n => <li key={n}><button type="button" onClick={() => on.look(n)}>{n}</button>{group && <button type="button" className="ed-cut" onClick={() => on.put([n], '')}>빼기</button>}</li>)}</ul>
      {group && <button type="button" className="ed-del ed-drop" onClick={on.drop}>묶음 없애기</button>}
      {group && <p className="ed-hint">표는 지워지지 않아요.</p>}
    </div>
  );
}
