// Dati 부가 기능을 화면에 잇는 곳. 판단은 engine/*.js(순수 함수, 시험 있음), PC 일은 src-tauri/src/pcinfo.rs.
// React에 기대지 않는다: App이 showText, setCard 등을 넘겨준다.
import { createFocus } from './engine/focus.js'
import { createMemos, memoLabel, timeLabel } from './engine/memo.js'
import { canReopen, resumeItems } from './engine/resume.js'
import { weeklyDue, weeklyText } from './engine/weekly.js'
import { createGrowth, createMood } from './engine/mood.js'
import { createResourceWatch, usageText } from './engine/resource.js'
import { CHOICES, buildPrompt, errorLines, maskSecrets, numbersChanged, translateStyle } from './engine/assist.js'
import { keepUrl } from './engine/timeline.js'

const RESOURCE_EVERY_MS = 30_000
const pageOf = (u) => (u || '').replace(/#.*$/, '').replace(/\/$/, '')
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const MOOD_TEXT = { happy: '기분 최고야', normal: '그냥 그래', sad: '조금 외로웠어...' }

/**
 * @param {object} d
 * @param {{get:Function,set:Function}} d.store
 * @param {{all:Function,latest:Function}} d.timeline
 * @param {(cmd:string,args?:object)=>Promise<any>} d.call
 * @param {(text:string,ms?:number,tone?:string)=>void} d.showText
 * @param {(card:object|null)=>void} d.setCard
 * @param {(fn:()=>Promise<any>)=>Promise<any>} d.busy       기다리는 동안 깃펜이 쓰는 동작
 * @param {(rect:number[]|null,label:string)=>void} d.point  깃펜으로 가리키기
 * @param {(level:string)=>void} d.onMood
 * @param {(t:number)=>string} d.dayKey
 */
export function createFeatures({ store, timeline, call, showText, setCard, busy, point, onMood, dayKey, now = Date.now }) {
  const focus = createFocus({ store, now })
  const memos = createMemos({ store, now })
  const mood = createMood({ store, now })
  const growth = createGrowth({ store, now })
  const resource = createResourceWatch({ now })
  let lastResource = 0
  let lastTick = 0
  let cardOpen = false

  const close = () => { cardOpen = false; setCard(null) }
  const open = (card) => { cardOpen = true; setCard(card) }
  const fail = (e) => showText(String(e?.message ?? e))
  const feel = (type) => onMood(mood.event(type))
  /** 버튼이 하는 일: 깃펜이 쓰는 동안 기다리고, 실패하면 말풍선으로 */
  const act = (fn) => () => busy(fn).catch(fail)

  // ── 다시 열기: 열려 있으면 앞으로, 아니면 새로 ─────────────
  async function reopen(g) {
    if (g.url) {
      const tabs = await call('browser_tabs').catch(() => [])
      const same = tabs.find((t) => pageOf(t.url) === pageOf(g.url))
      if (same) {
        point(await call('browser_activate', { client: same.client, tabId: same.tabId, windowId: same.windowId }).catch(() => null), g.title)
        return
      }
      const ok = await call('browser_open', { url: g.url, profile: g.tab?.profile || '', browser: g.tab?.browser || '' }).catch(() => false)
      if (!ok) await call('open_url', { url: g.url })
      return
    }
    const wins = await call('list_windows').catch(() => [])
    const it = wins.find((x) => x.kind === 'window' && (x.raw === g.title || x.window === g.title))
    if (it) { point(await call('activate_window', { item: it }).catch(() => null), g.title); return }
    if (!g.path) throw new Error('그 창은 다시 열 수 없어...')
    await call('launch_app', { path: g.path })
  }

  function resumeCard(auto = false) {
    const items = resumeItems(timeline.all(), now())
    if (!items.length) { if (!auto) showText('다시 열 만한 지난 기록이 없어. 내가 켜져 있던 시간만 기억해.'); return }
    open({
      title: '이어서 할까?',
      note: '지난번 마지막에 보던 것들이야.',
      items: items.map((g) => ({ id: g.key, label: g.title || g.app, sub: g.host || g.app, actions: [{ label: '열기', run: act(() => reopen(g)) }] })),
      actions: [
        { label: '모두 열기', main: true, run: act(async () => { close(); for (const g of [...items].reverse()) { await reopen(g).catch(() => {}); await wait(1_200) } showText('다 열었어. 이어서 하자!') }) },
        { label: '괜찮아', run: close },
      ],
    })
  }

  function weeklyCard(title = '지난 7일') {
    open({ title, note: weeklyText(timeline.all(), now()), actions: [{ label: '닫기', run: close }] })
  }

  // ── 할 일 메모 ────────────────────────────────────────────
  function addMemo(text) {
    const w = timeline.latest()
    if (!text && !w) { showText('어떤 창인지 모르겠어. 그 창을 한번 눌렀다가 다시 말해 줘.'); return }
    const win = w && { app: w.app, title: w.title, url: w.url || '', path: w.path || '', host: w.host, tab: w.tab }
    memos.add(text, win)
    showText(`적어 뒀어: ${(text || w.title).slice(0, 40)}${win ? '\n그 창을 다시 열면 알려 줄게.' : ''}`)
  }
  function memoCard() {
    const list = memos.all()
    if (!list.length) { close(); showText('할 일이 없어! "이거 나중에 해야 돼"라고 하면 적어 둘게.'); return }
    open({
      title: '할 일',
      items: [...list].reverse().map((m) => ({
        id: m.id, label: memoLabel(m), sub: m.text && m.win ? m.win.title : '',
        actions: [
          ...(m.win && canReopen(m.win) ? [{ label: '열기', run: act(() => reopen(m.win)) }] : []),
          { label: '끝', run: () => { memos.remove(m.id); feel('memo_done'); memoCard() } },
        ],
      })),
    })
  }

  // ── 글 정리·오류 설명: 서버의 로컬 qwen(/api/v1/dati/assist), 안 되면 이 PC의 모델 ──
  // 화면·탭·복사한 글은 바깥 AI로 보내지 않는다. 그래서 일반 대화(dativus_chat)로는 넘기지 않는다
  function answerCard(title, text) {
    open({
      title, note: text,
      actions: [
        { label: '복사', main: true, run: () => navigator.clipboard.writeText(text).then(() => { close(); showText('복사했어.') }).catch(fail) },
        { label: '닫기', run: close },
      ],
    })
  }
  async function assist(job, raw, title) {
    const text = maskSecrets(raw)
    close()
    showText('읽어 보는 중... 조금 걸릴 수 있어.', 0)
    let answer = null
    try {
      const r = await call('dati_assist', { task: job.task, text, style: job.style || '' })
      answer = r?.result && r.result + (r.clipped ? '\n\n(글이 길어서 앞과 뒤만 봤어)' : '')
    } catch { /* 서버가 꺼져 있거나 아직 이 기능이 없음 → 이 PC의 모델 */ }
    if (!answer) {
      showText('서버 모델이 답이 없어서 이 PC 모델로 하는 중... 처음에는 1~2분 걸려.', 0)
      answer = await call('local_llm', { prompt: buildPrompt(job, text) })
    }
    if (!answer) { showText('지금은 쓸 수 있는 모델이 없어... 서버가 켜지면 다시 해 줘.'); return }
    if (job.task !== 'error' && numbersChanged(text, answer, job)) {
      showText('숫자나 시간이 원문과 달라진 것 같아. 보내기 전에 꼭 확인해!', 15_000, 'sad')
    } else showText('다 됐어!', 3_000)
    answerCard(title, answer)
  }
  /** 복사했거나 끌어다 놓은 글 */
  function textCard(text) {
    const t = (text || '').trim()
    if (!t) { showText('복사한 글이 없어. 글을 먼저 복사해 줘.'); return }
    open({
      title: '이 글로 뭐 할까?',
      note: t.length > 120 ? t.slice(0, 120) + '…' : t,
      actions: CHOICES.map((c) => ({ label: c.label, run: act(() => assist(c, t, c.label)) })),
    })
  }
  async function clip({ task, style }) {
    const t = (await call('clipboard_text')).trim()
    if (!task || !t) { textCard(t); return }
    const job = { task, style: style === 'auto' ? translateStyle(t) : style }
    await assist(job, t, CHOICES.find((c) => c.task === job.task && c.style === job.style).label)
  }
  async function errorHelp() {
    close()
    showText('', 1)
    await wait(400)                     // 내 말풍선이 같이 읽히지 않게
    const lines = errorLines(await call('screen_text'))
    if (!lines) { showText('화면에서 오류 글을 못 찾았어. 오류를 복사해서 "복사한 글"로 줘도 돼.'); return }
    open({
      title: '이 오류 맞아?',
      note: lines,
      actions: [{ label: '설명해 줘', main: true, run: act(() => assist({ task: 'error' }, lines, '오류 설명')) }, { label: '아니야', run: close }],
    })
  }
  async function summarizeTab() {
    const tab = timeline.latest()?.tab
    if (!tab) { showText('지금 보던 게 브라우저 탭이 아니거나 확장이 없어. 글을 복사해서 줘도 돼.'); return }
    let text = await call('browser_read', { client: tab.client, tabId: tab.tabId }).catch(() => null)
    if (text == null) text = (await call('browser_tabs').catch(() => [])).find((t) => t.client === tab.client && t.tabId === tab.tabId)?.text
    if (!text || text.length < 200) { showText('이 페이지는 글을 읽을 수 없거나 너무 짧아.'); return }
    await assist({ task: 'summary' }, text, '세 줄 요약')
  }

  // ── PC 관리 ───────────────────────────────────────────────
  async function downloadsCard() {
    const files = await call('downloads_old')
    if (!files.length) { showText('일주일 넘은 설치 파일이나 압축 파일이 없어. 깨끗해!'); return }
    const size = (mb) => (mb >= 1024 ? `${(mb / 1024).toFixed(1)}GB` : `${Math.max(1, Math.round(mb))}MB`)
    open({
      title: '다운로드 정리', pick: true,
      note: `일주일 넘은 설치·압축 파일 ${files.length}개. 고른 것만 휴지통으로 옮겨.`,
      items: files.slice(0, 50).map((f) => ({ id: f.name, label: f.name, sub: `${size(f.mb)} · ${f.days}일 전` })),
      actions: [{ label: '휴지통으로', main: true, run: (names) => act(async () => {
        close()
        const done = await call('downloads_trash', { names })
        showText(done === names.length ? `${done}개를 휴지통으로 옮겼어.` : `${names.length}개 중 ${done}개만 옮겼어. 나머지는 쓰는 중일 수 있어.`)
      })() }, { label: '그만', run: close }],
    })
  }

  function growthText() {
    const g = growth.info()
    return `같이 보낸 시간 ${g.hours}시간, ${g.name}.\n${MOOD_TEXT[mood.level()]}${g.next ? `\n다음: ${g.next.name} (${g.next.hours}시간)` : ''}`
  }

  function startFocus(min) {
    const f = focus.start(min)
    close()
    showText(`${f.min}분 집중 시작! 딴짓하면 나 삐질 거야.`)
  }
  function stopFocus() { showText(focus.stop() ? '집중 끝냈어.' : '집중 중이 아니야.') }

  const RUN = {
    focus_start: (c) => startFocus(c.min),
    focus_stop: stopFocus,
    memo_add: (c) => addMemo(c.text),
    memo_list: memoCard,
    remind: (c) => { const m = memos.remind(c.text, c.at); showText(`${timeLabel(c.at)}에 알려 줄게: ${c.text}${m.early ? '\n10분 전에도 말할게.' : ''}`) },
    resume: () => resumeCard(),
    weekly: () => weeklyCard(),
    error_help: errorHelp,
    clip,
    summarize: summarizeTab,
    downloads: downloadsCard,
    resource: async () => showText(usageText(await call('resource_usage'))),
    growth: () => showText(growthText()),
  }
  const run = async (cmd) => { await RUN[cmd.type](cmd) }

  /** 버튼으로 바로 실행 (도와줘, 설명서의 해보기) */
  const start = (cmd) => act(async () => { close(); await run(cmd) })()

  function toolsCard() {
    const go = (type, extra) => () => start({ type, ...extra })
    open({
      title: '뭐 도와줄까?',
      actions: [
        { label: '이어하기', run: go('resume') },
        focus.get() ? { label: `집중 끝내기 (${focus.leftMin()}분)`, run: go('focus_stop') } : { label: '50분 집중', run: go('focus_start', { min: 50 }) },
        { label: '할 일 보기', run: go('memo_list') },
        { label: '이 창 나중에', run: go('memo_add', { text: '' }) },
        { label: '화면 오류 설명', run: go('error_help') },
        { label: '복사한 글', run: go('clip', { task: null, style: '' }) },
        { label: '보던 글 요약', run: go('summarize') },
        { label: '주간 회고', run: go('weekly') },
        { label: 'PC 상태', run: go('resource') },
        { label: '다운로드 정리', run: go('downloads') },
        { label: '우리 사이', run: go('growth') },
      ],
    })
  }

  // ── 5초마다 ───────────────────────────────────────────────
  /** s = { w, tab, category, streakSec, away } */
  function tick(s) {
    const t = now()
    const gap = lastTick ? (t - lastTick) / 1000 : 0
    lastTick = t

    const d = memos.due()
    if (d) {
      // 자리에 없어도 놓치지 않게 닫을 때까지 떠 있다
      open({
        title: d.early ? '10분 뒤야!' : d.late ? '늦게 알려 줘서 미안...' : '시간 됐어!',
        note: `${timeLabel(d.memo.at)} ${d.memo.text}`, actions: [{ label: '알았어', main: true, run: close }],
      })
    }

    const f = focus.tick(s.away ? null : s.category, s.streakSec)
    if (f?.type === 'warn') { feel('focus_warn'); showText(`집중한다며... ${focus.leftMin()}분 남았어.`, 8_000, 'sad') }
    else if (f?.type === 'done') {
      feel('focus_done')
      showText(f.late ? `${f.min}분 집중, 내가 꺼져 있는 동안 끝났어.` : `${f.min}분 끝! ${f.warned ? `딴짓 ${f.warned}번은 봐줄게. ` : '한 번도 딴짓 안 했네! '}10분 쉬자.`, 15_000)
    } else if (f?.type === 'break_over') showText('쉬는 시간 끝! 다시 해 볼까?', 10_000)

    if (s.away) return
    const up = growth.tick(gap)
    if (up) showText(`우리 같이 보낸 시간이 ${up.hours}시간이 됐어. 이제 ${up.name}야!\n${up.lines[0]}`, 15_000)

    if (s.w && !s.w.own) {
      const m = memos.onWindow({ app: s.w.app, title: s.tab?.title || s.w.title, url: s.tab ? keepUrl(s.tab.url) : '' })
      if (m) showText(`여기서 하려던 거 있잖아: ${memoLabel(m).slice(0, 60)}`, 12_000)
    }

    const day = dayKey(t)
    if (store.get('resumeAsked') !== day && !cardOpen) {
      store.set('resumeAsked', day)
      resumeCard(true)
    }
    if (!cardOpen && weeklyDue(store, t)) weeklyCard('이번 주 수고했어!')

    if (t - lastResource >= RESOURCE_EVERY_MS) {
      lastResource = t
      call('resource_usage').then((u) => { const r = resource.tick(u); if (r) showText(r.text, 12_000) }).catch(() => {})
    }
  }

  /** 쓰다듬을 때 가끔 하는 말 (같이 보낸 시간만큼 늘어난다) */
  function chatter(rng = Math.random) {
    const l = growth.lines()
    return l[Math.floor(rng() * l.length)]
  }

  return { run, start, tick, feel, close, toolsCard, textCard, reopen, chatter, open, act, moodLevel: mood.level }
}
