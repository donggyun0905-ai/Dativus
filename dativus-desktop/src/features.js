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
import { DEFAULTS, isQuiet } from './engine/settings.js'
import { briefing, todoLabel } from './engine/briefing.js'
import { MIN_TEXT, chooseSites, compareLines, comparePrompt, createResearch, findResearch, pickSites, researchText, searchUrl } from './engine/research.js'
import { decodePage, pageText, parseResults } from './webtext.js'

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
 * @param {()=>object} d.opts  지금 설정 (engine/settings.js)
 */
export function createFeatures({ store, timeline, call, showText, setCard, busy, point, onMood, dayKey, opts = () => DEFAULTS, now = Date.now }) {
  const focus = createFocus({ store, now, breakMin: () => opts().breakMin })
  const memos = createMemos({ store, now })
  const mood = createMood({ store, now })
  const growth = createGrowth({ store, now })
  const resource = createResourceWatch({ now })
  const studies = createResearch({ store, now })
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
  /** 새 탭으로. 확장이 있으면 쓰던 브라우저 프로필에, 없으면 기본 브라우저에 */
  async function openTab(url, tab) {
    const ok = await call('browser_open', { url, profile: tab?.profile || '', browser: tab?.browser || '' }).catch(() => false)
    if (!ok) await call('open_url', { url })
  }
  async function reopen(g) {
    if (g.url) {
      const tabs = await call('browser_tabs').catch(() => [])
      const same = tabs.find((t) => pageOf(t.url) === pageOf(g.url))
      if (same) {
        point(await call('browser_activate', { client: same.client, tabId: same.tabId, windowId: same.windowId }).catch(() => null), g.title)
        return
      }
      await openTab(g.url, g.tab)
      return
    }
    const wins = await call('list_windows').catch(() => [])
    const it = wins.find((x) => x.kind === 'window' && (x.raw === g.title || x.window === g.title))
    if (it) { point(await call('activate_window', { item: it }).catch(() => null), g.title); return }
    if (!g.path) throw new Error('그 창은 다시 열 수 없어...')
    await call('launch_app', { path: g.path })
  }

  // ── 아침 브리핑 ───────────────────────────────────────────
  /** 보여 줄 것이 없으면 false */
  function briefingCard() {
    const b = briefing(timeline.all(), memos.all(), now(), studies.all())
    if (!b) return false
    open({
      title: b.title,
      note: [b.last, b.todos.length ? '' : '적어 둔 할 일은 없어.', b.suggestion].filter(Boolean).join('\n'),
      items: b.todos.map((m) => ({ id: m.id, label: todoLabel(m), actions: [{ label: '끝', run: () => { memos.remove(m.id); feel('memo_done'); if (!briefingCard()) close() } }] })),
      actions: [
        ...(b.next ? [{ label: '이어서 열기', main: true, run: act(async () => { close(); await reopen(b.next) }) }, { label: '다른 것 고르기', run: () => resumeCard() }] : []),
        ...(b.later > 0 ? [{ label: `할 일 ${b.later}개 더`, run: memoCard }] : []),
        { label: '알았어', run: close },
      ],
    })
    return true
  }

  function resumeCard() {
    const items = resumeItems(timeline.all(), now())
    if (!items.length) { showText('다시 열 만한 지난 기록이 없어. 내가 켜져 있던 시간만 기억해.'); return }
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
  /** 답 또는 null(쓸 모델이 없음). onLocal: 이 PC의 모델로 넘어갈 때 */
  async function model(job, text, onLocal) {
    if (!opts().localOnly) try {
      const r = await call('dati_assist', { task: job.task, text, style: job.style || '' })
      if (r?.result) return r.result + (r.clipped ? '\n\n(글이 길어서 앞과 뒤만 봤어)' : '')
    } catch { /* 서버가 꺼져 있거나 아직 이 기능이 없음 → 이 PC의 모델 */ }
    onLocal?.()
    return call('local_llm', { prompt: buildPrompt(job, text) })
  }
  async function assist(job, raw, title) {
    const text = maskSecrets(raw)
    close()
    showText('읽어 보는 중... 조금 걸릴 수 있어.', 0)
    const answer = await model(job, text, () => showText(opts().localOnly ? '이 PC 모델로 읽는 중... 처음에는 1~2분 걸려.' : '서버 모델이 답이 없어서 이 PC 모델로 하는 중... 처음에는 1~2분 걸려.', 0))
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

  // ── 자료 조사하고 기억하기 ────────────────────────────────
  const readPage = async (url) => decodePage(await call('research_fetch', { url }))
  async function research(topic) {
    if (!topic) { showText('뭘 조사할까? "도커 네트워크 자료 조사해줘"처럼 말해 줘.'); return }
    close()
    showText(`'${topic}' 자료 찾는 중...`, 0)
    const found = pickSites(await readPage(searchUrl(topic)).then(parseResults).catch(() => []))
    if (!found.length) {
      await call('open_url', { url: `https://duckduckgo.com/?${new URLSearchParams({ q: topic })}` })
      showText('검색 결과를 못 읽어서 검색 페이지를 열었어. 골라 보고 "이 글 요약해줘"라고 해 줘.')
      return
    }
    const pages = await Promise.all(found.map(async (s) => ({ ...s, text: await readPage(s.url).then(pageText).catch(() => '') })))
    const sites = chooseSites(pages, opts().sites)
    const tab = timeline.latest()?.tab
    for (const s of sites) { await openTab(s.url, tab).catch(() => {}); await wait(400) }

    let noModel = false
    for (const [i, s] of sites.entries()) {
      if (noModel || s.text.length < MIN_TEXT) continue
      showText(`탭 ${sites.length}개 열었어. 읽고 정리하는 중... (${i + 1}/${sites.length})`, 0)
      const text = maskSecrets(s.text.slice(0, 5_000))
      const a = await model({ task: 'summary' }, text).catch(() => null)
      if (!a) noModel = true
      else s.summary = a + (numbersChanged(text, a, { task: 'summary' }) ? '\n(숫자는 원문에서 확인해)' : '')
    }
    const read = sites.filter((s) => s.summary)
    let diff = ''
    if (read.length >= 2) {
      showText('서로 다른 점 보는 중...', 0)
      diff = compareLines(await call('local_llm', { prompt: comparePrompt(topic, read) }).catch(() => ''), read)
    }
    const r = studies.add(topic, sites, diff)
    // 정리하는 동안 알림이 떴으면 덮지 않는다
    if (cardOpen) { showText('조사 끝! "조사한 거 보여줘"라고 하면 보여 줄게.', 12_000); return }
    showText(read.length ? '조사 끝! 기억해 둘게.' : '탭은 열었는데 쓸 수 있는 모델이 없어서 정리는 못 했어.', 6_000)
    studyCard(r)
  }
  function studyCard(r) {
    open({
      title: `조사: ${r.topic}`,
      tall: true,
      items: [...(r.diff ? [{ id: 'diff', label: '사이트마다 다른 점', body: r.diff }] : []), ...r.sites.map((s) => ({ id: s.url, label: s.title, sub: s.host, body: s.summary || '글을 읽지 못했어. 직접 열어 봐.', actions: [{ label: '열기', run: act(() => reopen(s)) }] }))],
      actions: [
        { label: '모두 열기', main: true, run: act(async () => { close(); for (const s of r.sites) { await reopen(s).catch(() => {}); await wait(400) } }) },
        { label: '복사', run: () => navigator.clipboard.writeText(researchText(r)).then(() => showText('복사했어.')).catch(fail) },
        { label: '조사 목록', run: () => studiesCard('') },
      ],
    })
  }
  function studiesCard(q) {
    const all = studies.all()
    if (!all.length) { close(); showText('아직 조사한 게 없어. "도커 네트워크 자료 조사해줘"처럼 말해 줘.'); return }
    const hits = findResearch(all, q, now())
    if (hits.length === 1) { studyCard(hits[0]); return }
    open({
      title: hits.length ? '조사한 것' : '그건 조사한 적이 없어',
      note: hits.length ? '' : '대신 지금까지 조사한 것들이야.',
      items: (hits.length ? hits : findResearch(all, '', now())).map((r) => ({
        id: r.id, label: r.topic, sub: `${timeLabel(r.at)} · 사이트 ${r.sites.length}곳`,
        actions: [{ label: '보기', run: () => studyCard(r) }, { label: '지우기', run: () => { studies.remove(r.id); studiesCard('') } }],
      })),
    })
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
    const f = focus.start(min ?? opts().focusMin)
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
    briefing: () => { if (!briefingCard()) showText('아직 쌓인 기록이나 메모가 없어. 내일부터 정리해 줄게.') },
    research: (c) => research(c.topic),
    research_list: (c) => studiesCard(c.q || ''),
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
        { label: '오늘 브리핑', run: go('briefing') },
        { label: '이어하기', run: go('resume') },
        { label: '조사한 것', run: go('research_list') },
        focus.get() ? { label: `집중 끝내기 (${focus.leftMin()}분)`, run: go('focus_stop') } : { label: `${opts().focusMin}분 집중`, run: go('focus_start', { min: null }) },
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
      showText(f.late ? `${f.min}분 집중, 내가 꺼져 있는 동안 끝났어.` : `${f.min}분 끝! ${f.warned ? `딴짓 ${f.warned}번은 봐줄게. ` : '한 번도 딴짓 안 했네! '}${opts().breakMin}분 쉬자.`, 15_000)
    } else if (f?.type === 'break_over') showText('쉬는 시간 끝! 다시 해 볼까?', 10_000)

    if (s.away) return
    const up = growth.tick(gap)
    if (up) showText(`우리 같이 보낸 시간이 ${up.hours}시간이 됐어. 이제 ${up.name}야!\n${up.lines[0]}`, 15_000)

    // 여기부터는 Dati가 먼저 거는 말: 설정에서 끄거나 조용한 시간이면 하지 않는다
    const o = opts()
    if (isQuiet(o, t)) return
    if (o.sayMemo && s.w && !s.w.own) {
      const m = memos.onWindow({ app: s.w.app, title: s.tab?.title || s.w.title, url: s.tab ? keepUrl(s.tab.url) : '' })
      if (m) showText(`여기서 하려던 거 있잖아: ${memoLabel(m).slice(0, 60)}`, 12_000)
    }

    const day = dayKey(t)
    if (o.sayBriefing && store.get('briefed') !== day && !cardOpen) {
      store.set('briefed', day)
      briefingCard()
    }
    if (o.sayWeekly && !cardOpen && weeklyDue(store, t)) weeklyCard('이번 주 수고했어!')

    if (o.sayPc && t - lastResource >= RESOURCE_EVERY_MS) {
      lastResource = t
      call('resource_usage').then((u) => { const r = resource.tick(u); if (r) showText(r.text, 12_000) }).catch(() => {})
    }
  }

  /** 쓰다듬을 때 가끔 하는 말 (같이 보낸 시간만큼 늘어난다) */
  function chatter(rng = Math.random) {
    const l = growth.lines()
    return l[Math.floor(rng() * l.length)]
  }

  /** 설정창: 몇 개 있는지, 모두 지우기 */
  const counts = () => ({ memos: memos.all().length, research: studies.all().length })
  const clear = (what) => { close(); store.set(what, []) }

  return { run, start, tick, counts, clear, feel, close, toolsCard, textCard, reopen, chatter, open, act, moodLevel: mood.level }
}
