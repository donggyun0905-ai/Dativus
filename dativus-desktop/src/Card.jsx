import { useState } from 'react'

/**
 * 고르는 칸 (할 일, 확인, 조사 결과 등). 말풍선과 답변 창이 같이 쓴다.
 * card = engine/place.js의 viewCard가 만든 모습. 버튼을 누르면 onAct({ item?, label, picked })로 알린다.
 * pick이면 항목마다 체크 칸이 생기고, 아래 버튼에 고른 id 목록이 같이 간다.
 */
export default function Card({ card, onAct, onClose }) {
  const [picked, setPicked] = useState([])
  const [copied, setCopied] = useState(false)
  const toggle = (id) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))
  // 복사는 누른 창에서 바로 (다른 창은 초점이 없어서 복사할 수 없다)
  const press = (a, item) => {
    if (a.copy) { navigator.clipboard.writeText(a.copy).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1_500) }, () => {}); return }
    onAct({ item, label: a.label, picked })
  }
  const has = picked.filter((id) => card.items?.some((i) => i.id === id)).length
  return (
    <div className="card" role="group" aria-label={card.title}>
      <div className="card-head">
        <strong>{card.title}</strong>
        {onClose && <button className="card-x" aria-label="닫기" onClick={onClose}>×</button>}
      </div>
      {card.note && <div className="card-note">{card.note}</div>}
      {card.items?.length > 0 && (
        <ul className="card-list">
          {card.items.map((it) => (
            <li key={it.id}>
              <label title={it.label}>
                {card.pick && <input type="checkbox" checked={picked.includes(it.id)} onChange={() => toggle(it.id)} />}
                <span className="card-label">{it.label}{it.sub && <small>{it.sub}</small>}</span>
              </label>
              {it.actions?.map((a) => <button key={a.label} onClick={() => press(a, it.id)}>{a.label}</button>)}
              {it.body && <div className="card-body">{it.body}</div>}
            </li>
          ))}
        </ul>
      )}
      {card.actions?.length > 0 && (
        <div className="card-actions">
          {card.actions.map((a) => (
            <button key={a.label} className={a.main ? 'main' : ''} disabled={card.pick && a.main && !has} onClick={() => press(a)}>
              {a.copy && copied ? '복사했어' : a.label}{card.pick && a.main && has ? ` (${has})` : ''}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
