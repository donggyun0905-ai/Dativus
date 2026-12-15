// 큰 답변 창 (항상 위, index.html#panel). Dativus 웹 채팅과 같은 모습으로 긴 답, 요약, 조사 결과, 설명서를 보여 준다.
// 내용의 주인은 Dati 창이다: 'panel-hello'로 달라고 하고 'panel-state'로 받고 'panel-do'로 부탁한다.
import { memo, useEffect, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkBreaks from 'remark-breaks'
import { call, emitAll } from './platform.js'
import { useBus } from './bus.js'
import { PLACEHOLDER } from './character/sprites.js'
import Card from './Card.jsx'
import Guide from './Guide.jsx'
import './Bubble.css'
import './Panel.css'

const send = (type, more) => emitAll('panel-do', { type, ...more })

/** 웹의 대시보드용 덩어리는 여기서 못 그린다 → 뺀다. 제목·목록 앞에 빈 줄이 없으면 넣는다 */
const tidy = (t) => t
  .replace(/```json:(?:DASHBOARD|CANVAS)[\s\S]*?```/gi, '')
  .replace(/([^\n])\n(#{1,4} )/g, '$1\n\n$2')
  .trim()

const MD = {
  // 주소는 쓰던 브라우저로. 그림은 바깥에서 받아 오지 않는다
  a: ({ href, children }) => <a href={href} onClick={(e) => { e.preventDefault(); if (/^https?:/.test(href || '')) call('open_url', { url: href }).catch(() => {}) }}>{children}</a>,
  img: ({ alt }) => <span>{alt}</span>,
  table: ({ children }) => <div className="md-table"><table>{children}</table></div>,
}
const Answer = memo(({ text }) => <div className="md"><ReactMarkdown remarkPlugins={[remarkGfm, remarkBreaks]} components={MD}>{tidy(text)}</ReactMarkdown></div>)

function Entry({ e, hint }) {
  if (e.card) return <section className="entry"><small>Dati</small><Card card={e.card} onAct={(a) => send('act', { id: e.id, ...a })} /></section>
  return (
    <>
      <section className="entry mine"><small>나</small><div className="q">{e.q}</div></section>
      {e.text == null && <section className="entry"><small>Dati</small><div className="wait" role="status"><i /><i /><i /><span>{hint || '생각 중...'}</span></div></section>}
      {e.text && <section className="entry"><small>Dati</small><Answer text={e.text} /></section>}
    </>
  )
}

export default function Panel() {
  const [st, setSt] = useState(null)   // { view, entries, busy, hint }
  const [text, setText] = useState('')
  const end = useRef(null)
  const input = useRef(null)
  useBus({ 'panel-state': setSt }, () => emitAll('panel-hello'))
  const view = st?.view ?? 'feed'
  const lastId = st?.entries.at(-1)?.id
  const lastDone = st?.entries.at(-1)?.text != null

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !e.isComposing) send('close') }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  // 새 답은 첫머리부터 읽게 그 시작으로 내린다 (맨 아래로 내리면 긴 글의 끝이 보인다)
  useEffect(() => { if (view === 'feed') end.current?.lastElementChild?.scrollIntoView({ block: 'start' }) }, [lastId, lastDone, view])
  useEffect(() => { if (st && !st.busy && document.hasFocus()) input.current?.focus() }, [st?.busy])

  const submit = (e) => {
    e.preventDefault()
    const q = text.trim()
    if (!q || st?.busy) return
    setText('')
    send('ask', { q })
  }
  return (
    <div className="panel">
      <header data-tauri-drag-region>
        <img src={PLACEHOLDER} alt="" draggable={false} data-tauri-drag-region />
        <strong data-tauri-drag-region>DATIVUS</strong>
        <nav>
          <button className={view === 'feed' ? 'on' : ''} onClick={() => send('view', { view: 'feed' })}>대화</button>
          <button className={view === 'guide' ? 'on' : ''} onClick={() => send('view', { view: 'guide' })}>설명서</button>
        </nav>
        <span className="space" data-tauri-drag-region />
        {view === 'feed' && st?.entries.length > 0 && <button className="quiet" disabled={st.busy} onClick={() => send('clear')}>비우기</button>}
        <button className="x" aria-label="닫기" title="닫기 (Esc)" onClick={() => send('close')}>×</button>
      </header>
      {view === 'guide' ? <main key="guide" className="guide"><Guide onTry={(cmd) => send('cmd', { cmd })} /></main> : (
        <main key="feed">
          <div className="feed" ref={end}>
            {st && !st.entries.length && <p className="empty">긴 답과 요약, 조사한 것이 여기에 떠.<br />아래에 바로 물어봐도 돼.</p>}
            {st?.entries.map((e) => <Entry key={e.id} e={e} hint={st.hint} />)}
          </div>
        </main>
      )}
      {view === 'feed' && (
        <form onSubmit={submit}>
          <input ref={input} value={text} disabled={st?.busy} aria-label="Dati에게 물어보기" placeholder={st?.busy ? st.hint || '기다리는 중...' : '이어서 물어보기'} onChange={(e) => setText(e.target.value)} />
          <button aria-label="보내기" disabled={st?.busy || !text.trim()}>→</button>
        </form>
      )}
    </div>
  )
}
