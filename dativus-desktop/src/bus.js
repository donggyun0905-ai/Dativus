import { useEffect, useRef } from 'react'
import { listenAll } from './platform.js'

/** 창 사이 이벤트 듣기. on = { 이름: 함수 } (이름은 바뀌지 않아야 한다). 다 걸리면 onReady */
export function useBus(on, onReady) {
  const now = useRef(on)
  now.current = on
  useEffect(() => {
    let alive = true
    const offs = []
    Promise.all(Object.keys(now.current).map((name) => listenAll(name, (p) => now.current[name](p)).then((u) => (alive ? offs.push(u) : u()))))
      .then(() => alive && onReady?.())
    return () => { alive = false; offs.forEach((u) => u()) }
  }, [])
}
