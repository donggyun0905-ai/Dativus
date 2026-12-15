import { useState } from 'react'

/**
 * 고르는 칸 (이어하기 목록, 할 일, 확인 등). 캐릭터 위에 뜨고 닫기로 사라진다.
 * card = { title, note?, pick?, tall?(창 전체 높이), items?: [{ id, label, sub?, body?, actions?: [{ label, run }] }], actions?: [{ label, run, main? }] }
 * pick이면 항목마다 체크 칸이 생기고, 아래 버튼의 run에 고른 id 목록이 넘어간다.
 */
export default function Card({ card, onClose }) {
  const [picked, setPicked] = useState([])
  const toggle = (id) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))
  return (
    <div className={`card ${card.tall ? 'tall' : ''}`} role="dialog" aria-label={card.title}>
      <div className="card-head">
        <strong>{card.title}</strong>
        <button className="card-x" aria-label="닫기" onClick={onClose}>×</button>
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
              {it.actions?.map((a) => <button key={a.label} onClick={a.run}>{a.label}</button>)}
              {it.body && <div className="card-body">{it.body}</div>}
            </li>
          ))}
        </ul>
      )}
      {card.actions?.length > 0 && (
        <div className="card-actions">
          {card.actions.map((a) => (
            <button key={a.label} className={a.main ? 'main' : ''} disabled={card.pick && a.main && !picked.length} onClick={() => a.run(picked)}>
              {a.label}{card.pick && a.main && picked.length ? ` (${picked.length})` : ''}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
