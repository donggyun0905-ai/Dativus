import { useState } from 'react'
import { GUIDE, INTRO } from './engine/guide.js'

/** 설명서 (답변 창의 "설명서"). 왼쪽에서 고르면 오른쪽에 자세히, "해보기"는 그 기능을 바로 실행 */
export default function Guide({ onTry }) {
  const [item, setItem] = useState(GUIDE[0].items[0])
  return (
    <>
      <p className="guide-intro">{INTRO}</p>
      <div className="guide-cols">
        <div className="guide-list">
          {GUIDE.map((g) => (
            <section key={g.group}>
              <h4>{g.group}</h4>
              {g.items.map((it) => <button key={it.id} className={it === item ? 'on' : ''} aria-pressed={it === item} onClick={() => setItem(it)}>{it.title}</button>)}
            </section>
          ))}
        </div>
        <article className="guide-item">
          <h3>{item.title}</h3>
          <p>{item.what}</p>
          {item.say.length > 0 && <><h4>이렇게 말해 봐</h4><ul className="guide-say">{item.say.map((s) => <li key={s}>{s}</li>)}</ul></>}
          {item.note && <p className="guide-note">{item.note}</p>}
          {item.cmd && <button className="main" onClick={() => onTry(item.cmd)}>해보기</button>}
        </article>
      </div>
    </>
  )
}
