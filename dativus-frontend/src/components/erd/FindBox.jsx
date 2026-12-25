import { useMemo, useState } from 'react';
import { search } from '../../utils/erdTidy';

const KIND = { table: '표', column: '칸', memo: '메모', group: '묶음' };

/** 표·칸·설명·메모·묶음 찾기 */
export default function FindBox({ model, extra, disabled, onGo }) {
  const [text, setText] = useState(''), [at, setAt] = useState(0), [open, setOpen] = useState(false);
  const found = useMemo(() => (open ? search(model, extra, text) : []), [open, model, extra, text]);
  const go = (r) => { if (!r) return; setOpen(false); onGo(r); };
  const key = (e) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setAt(i => (found.length ? (i + (e.key === 'ArrowDown' ? 1 : found.length - 1)) % found.length : 0)); }
    if (e.key === 'Enter') { e.preventDefault(); go(found[at]); }
    if (e.key === 'Escape') { setOpen(false); e.stopPropagation(); }
  };
  return (
    <div className="ed-find" onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}>
      <input value={text} disabled={disabled} placeholder="표·칸·메모 찾기" role="combobox" aria-label="표·칸·메모 찾기" aria-expanded={open && !!text.trim()} aria-controls="ed-found" aria-activedescendant={found[at] ? `ed-found-${at}` : undefined}
        onFocus={() => setOpen(true)} onChange={e => { setText(e.target.value); setAt(0); setOpen(true); }} onKeyDown={key} />
      {open && text.trim() && (
        <ul id="ed-found" role="listbox">
          {found.map((r, i) => <li key={`${r.kind}${r.id || r.name}`} id={`ed-found-${i}`} role="option" aria-selected={i === at} onMouseDown={e => e.preventDefault()} onMouseEnter={() => setAt(i)} onClick={() => go(r)}><i>{KIND[r.kind]}</i><b>{r.name}</b><small>{r.more}</small></li>)}
          {!found.length && <li className="none">찾는 것이 없어요</li>}
        </ul>
      )}
    </div>
  );
}
