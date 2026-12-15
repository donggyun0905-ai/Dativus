import { useState } from 'react'
import { GUIDE, INTRO } from './engine/guide.js'

/** 설명서 (우클릭 → 설명서). 목록에서 누르면 자세히, "해보기"는 그 기능을 바로 실행 */
export default function Guide({ onTry, onClose }) {
  const [item, setItem] = useState(null)
  return (
    <div className="card guide" role="dialog" aria-label="설명서">
      <div className="card-head">
        {item ? <button className="guide-back" onClick={() => setItem(null)}>‹ 목록</button> : <strong>Dati 설명서</strong>}
        <button className="card-x" aria-label="닫기" onClick={onClose}>×</button>
      </div>
      {item ? (
        <div className="guide-body" key={item.id}>
          <h3>{item.title}</h3>
          <p>{item.what}</p>
          {item.say.length > 0 && <>
            <h4>이렇게 말해 봐</h4>
            <ul className="guide-say">{item.say.map((s) => <li key={s}>{s}</li>)}</ul>
          </>}
          {item.note && <p className="guide-note">{item.note}</p>}
          {item.cmd && <button className="main" onClick={() => onTry(item.cmd)}>해보기</button>}
        </div>
      ) : (
        <div className="guide-body" key="list">
          <p>{INTRO}</p>
          {GUIDE.map((g) => (
            <section key={g.group}>
              <h4>{g.group}</h4>
              <div className="guide-items">
                {g.items.map((it) => <button key={it.id} onClick={() => setItem(it)}>{it.title}</button>)}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  )
}
