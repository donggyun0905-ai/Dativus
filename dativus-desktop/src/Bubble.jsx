// 머리 위 말풍선 (따로 뜨는 창, index.html#bubble). 짧은 말과 작은 카드만. 긴 것은 Panel.jsx.
// 내용 크기를 재서 Rust(panes.rs)에 알리면 창을 그 크기로 Dati 머리 위에 둔다. 초점은 받지 않는다.
import { useLayoutEffect, useRef, useState } from 'react'
import { call, emitAll } from './platform.js'
import { useBus } from './bus.js'
import Card from './Card.jsx'
import './Bubble.css'

const PAD = 14   // 그림자와 꼬리 자리 (Bubble.css의 .bubble과 같게)

export default function Bubble() {
  const [st, setSt] = useState({ say: null, card: null })
  const [tail, setTail] = useState({ side: 'above', at: 60 })
  const box = useRef(null)
  const { say, card } = st
  useBus({ 'bubble-state': setSt, 'bubble-tail': setTail }, () => emitAll('bubble-hello'))

  useLayoutEffect(() => {
    let last = ''
    const fit = () => {
      const w = box.current ? box.current.offsetWidth + PAD * 2 : 0
      const h = box.current ? box.current.offsetHeight + PAD * 2 : 0
      if (last === `${w}x${h}`) return
      last = `${w}x${h}`
      call('bubble_fit', { w, h }).then((t) => t && setTail(t)).catch(() => {})
    }
    fit()
    if (!box.current) return
    const ro = new ResizeObserver(fit)
    ro.observe(box.current)
    return () => ro.disconnect()
  }, [st])

  if (!say && !card) return null
  return (
    <>
      <div ref={box} className={`bubble tone-${say?.tone ?? 'default'}`} role="status">
        {say && <div className="say">{say.text}</div>}
        {card && <Card key={card.title + (card.items?.length ?? '')} card={card} onClose={() => emitAll('bubble-do', { type: 'close' })} onAct={(a) => emitAll('bubble-do', { type: 'act', ...a })} />}
      </div>
      <i className={`tail ${tail.side} tone-${say?.tone ?? 'default'}`} style={tail.side === 'above' ? { left: tail.at } : { top: tail.at }} />
    </>
  )
}
