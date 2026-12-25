import { memo, useEffect, useRef, useState } from 'react';
import { MEMO_COLORS, MEMO_NAMES } from '../../utils/erdTidy';

/** 그림 위의 메모지. 누르면 바로 쓰고, 다른 곳을 누르면 저장된다. 머리를 끌면 옮겨진다 */
function MemoNode({ data, selected }) {
  const { note, fresh, locked, onSave, onDrop } = data;
  const [text, setText] = useState(note.text), [seen, setSeen] = useState(note.text);
  const box = useRef(null);
  if (seen !== note.text) { setSeen(note.text); setText(note.text); }
  useEffect(() => {                                        // 크기를 재는 동안은 숨어 있어서 초점이 안 들어간다. 보일 때까지 몇 번 해 본다
    if (!fresh) return undefined;
    let left = 20, timer;
    const go = () => { box.current?.focus({ preventScroll: true }); if (document.activeElement !== box.current && left--) timer = setTimeout(go, 25); };
    go();
    return () => clearTimeout(timer);
  }, [fresh]);
  useEffect(() => { const b = box.current; if (b) { b.style.height = 'auto'; b.style.height = `${Math.max(60, b.scrollHeight)}px`; } }, [text]);
  return (
    <div className={`ed-memo${selected ? ' chosen' : ''}`} style={{ background: MEMO_COLORS[note.color] || MEMO_COLORS[0] }}>
      <div className="ed-memo-head">
        {MEMO_COLORS.map((c, i) => <button key={c} type="button" className="nodrag" disabled={locked} aria-label={`메모 색 ${MEMO_NAMES[i]}`} aria-pressed={note.color === i} style={{ background: c }} onClick={() => onSave(note.id, { color: i })} />)}
        <button type="button" className="nodrag ed-memo-x" disabled={locked} aria-label="메모 지우기" onClick={() => onDrop(note.id)}>×</button>
      </div>
      <textarea ref={box} className="nodrag nopan nowheel" value={text} readOnly={locked} maxLength={2000} rows={2} aria-label="메모" placeholder="여기에 적어 주세요"
        onChange={e => setText(e.target.value)} onBlur={() => text !== note.text && onSave(note.id, { text })} onKeyDown={e => { if (e.key === 'Escape' && !e.nativeEvent.isComposing) { e.stopPropagation(); e.currentTarget.blur(); } }} />
    </div>
  );
}
export default memo(MemoNode);
