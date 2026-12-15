// Dati 탭 도우미: Dati 데스크톱 앱(ws://127.0.0.1:47321)에 접속해서
// 요청이 올 때만 탭 목록과 본문 앞부분을 보내고, 고른 탭으로 옮긴다.
// 본문은 이 PC 안에서만 오가며 확장도 Dati도 저장하지 않는다.

const URL_ = 'ws://127.0.0.1:47321'
const TEXT_MAX = 1500
const READ_MAX = 8000
// 본문을 읽지 않는 주소 (제목과 주소만 보냄). 옵션에서 더 넣을 수 있다.
const DEFAULT_SKIP = ['bank', 'banking', 'pay', 'wallet', 'login', 'signin', 'accounts.google.com', 'password', 'checkout']

let ws = null
let pingTimer = 0

async function settings() {
  const s = await chrome.storage.local.get({ profile: '', skip: DEFAULT_SKIP })
  return s
}

function browserName() {
  const ua = navigator.userAgent
  return ua.includes('Edg/') ? 'Edge' : ua.includes('Firefox') ? 'Firefox' : 'Chrome'
}

function connect() {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return
  try { ws = new WebSocket(URL_) } catch { return }
  ws.onopen = async () => {
    const s = await settings()
    ws.send(JSON.stringify({ type: 'hello', profile: s.profile || '이름 없는 프로필', browser: browserName() }))
    clearInterval(pingTimer)
    // 서비스 워커는 30초 동안 할 일이 없으면 잠든다. 웹소켓에 20초마다 보내면 깨어 있다 (Chrome 116+)
    pingTimer = setInterval(() => ws?.readyState === WebSocket.OPEN && ws.send('{"type":"ping"}'), 20_000)
  }
  ws.onmessage = (ev) => handle(JSON.parse(ev.data)).catch((e) => console.warn('[Dati]', e))
  ws.onclose = () => { clearInterval(pingTimer); ws = null }
  ws.onerror = () => {}
}

// 페이지 본문 앞부분: 화면에 보이는 글자(innerText)만, 입력칸 값은 읽지 않는다
function pageText(max) {
  const t = (document.body?.innerText || '').replace(/\s+/g, ' ').trim()
  return t.slice(0, max)
}

async function readText(tab, skip, max = TEXT_MAX) {
  const url = tab.url || ''
  if (!/^https?:/.test(url) || tab.discarded || tab.status !== 'complete') return ''
  const low = url.toLowerCase()
  if (skip.some((k) => k && low.includes(k.toLowerCase()))) return ''
  try {
    const [r] = await Promise.race([
      chrome.scripting.executeScript({ target: { tabId: tab.id }, func: pageText, args: [max] }),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 800)),
    ])
    return r?.result || ''
  } catch { return '' }
}

async function listTabs() {
  const { skip } = await settings()
  const tabs = await chrome.tabs.query({})
  return Promise.all(tabs.filter((t) => !t.incognito).map(async (t) => ({
    tabId: t.id, windowId: t.windowId, title: t.title || '', url: t.url || '',
    active: !!t.active, audible: !!t.audible, text: await readText(t, skip),
  })))
}

async function activate(tabId, windowId) {
  await chrome.tabs.update(tabId, { active: true })
  const w = await chrome.windows.update(windowId, { focused: true, state: 'normal' }).catch(() => chrome.windows.update(windowId, { focused: true }))
  const tab = await chrome.tabs.get(tabId)
  return { title: tab.title || '', windowState: w?.state }
}

// 이어하기: 닫힌 탭을 새 탭으로 다시 연다
async function openTab(url) {
  if (!/^https?:\/\//.test(url || '')) return { ok: false }
  const tab = await chrome.tabs.create({ url, active: true })
  await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {})
  return { ok: true }
}

// 긴 글 요약: 사용자가 시킨 탭 하나의 본문만
async function readOne(tabId) {
  const { skip } = await settings()
  return { text: await readText(await chrome.tabs.get(tabId), skip, READ_MAX) }
}

async function handle(msg) {
  if (!msg?.req) return
  let data
  try {
    if (msg.type === 'list') data = await listTabs()
    else if (msg.type === 'activate') data = await activate(msg.tabId, msg.windowId)
    else if (msg.type === 'open') data = await openTab(msg.url)
    else if (msg.type === 'read') data = await readOne(msg.tabId)
    else data = { error: 'unknown' }
  } catch (e) { data = { error: String(e?.message || e) } }
  ws?.send(JSON.stringify({ type: 'reply', req: msg.req, data }))
}

// Dati가 나중에 켜져도 붙도록: 브라우저 시작, 설치, 그리고 1분마다 다시 시도
chrome.runtime.onStartup.addListener(connect)
chrome.runtime.onInstalled.addListener(connect)
chrome.alarms?.create?.('dati-reconnect', { periodInMinutes: 1 })
chrome.alarms?.onAlarm.addListener((a) => a.name === 'dati-reconnect' && connect())
chrome.storage.onChanged.addListener(() => { ws?.close(); connect() })
connect()
