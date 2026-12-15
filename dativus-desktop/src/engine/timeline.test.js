import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createTimeline, parseTimeQuery, searchTimeline, segmentLabel, timelineTarget, daySummaryText, MIN_SEGMENT_SEC } from './timeline.js'

const MIN = 60_000
const T0 = new Date(2026, 11, 13, 14, 0, 0).getTime()   // 14:00 지역 시각

function clock(t = T0) {
  const c = { t, now: () => c.t, add: (ms) => { c.t += ms } }
  return c
}

const claude = { app: 'msedge.exe', title: 'Claude - 개인 - Microsoft Edge', category: 'ai_chat',
  tab: { client: 'c1', tabId: 7, windowId: 1, url: 'https://claude.ai/chat/x', title: 'Dati 작업', profile: '개인', browser: 'Edge' } }
const yt = { app: 'msedge.exe', title: 'YouTube', category: 'video',
  tab: { client: 'c1', tabId: 9, windowId: 1, url: 'https://www.youtube.com/watch?v=1', title: '고양이 영상 - YouTube' } }
const code = { app: 'Code.exe', title: 'App.jsx - dativus - Visual Studio Code', category: 'work' }

function run(tl, c, sample, minutes) {
  for (let i = 0; i < minutes * 12; i++) { tl.observe(sample); c.add(5000) }
}

test('창이 바뀌면 구간을 닫고, 짧게 스친 창은 버린다', () => {
  const c = clock()
  let saved = []
  const closed = []
  const tl = createTimeline({ load: () => [], save: (l) => { saved = l }, now: c.now, onClose: (s) => closed.push(s) })
  run(tl, c, claude, 10)
  run(tl, c, code, (MIN_SEGMENT_SEC - 5) / 60)   // 10초만
  run(tl, c, yt, 5)
  tl.observe(null)
  assert.deepEqual(saved.map((s) => s.host || s.app), ['claude.ai', 'youtube.com'])
  assert.equal(closed.length, 2)
  assert.equal(saved[0].tab.profile, '개인')
  assert.ok(!('url' in saved[0].tab), '주소 전체는 남기지 않는다')
})

test('자리를 비워 샘플이 끊기면 구간이 나뉜다', () => {
  const c = clock()
  let saved = []
  const tl = createTimeline({ load: () => [], save: (l) => { saved = l }, now: c.now })
  run(tl, c, code, 3)
  c.add(10 * MIN)
  run(tl, c, code, 3)
  tl.close()
  assert.equal(saved.length, 2)
})

test('7일 지난 기록은 버린다', () => {
  const c = clock()
  const old = { key: 'win:x:y', start: T0 - 9 * 24 * 60 * MIN, end: T0 - 8 * 24 * 60 * MIN, title: 'old' }
  let saved = []
  const tl = createTimeline({ load: () => [old], save: (l) => { saved = l }, now: c.now })
  run(tl, c, code, 1); tl.close()
  assert.deepEqual(saved.map((s) => s.title), [code.title])
})

test('시간 표현 읽기', () => {
  const q = parseTimeQuery('30분 전에 보던 탭 띄워줘', T0)
  assert.equal(q.at, T0 - 30 * MIN)
  assert.ok(q.from < q.at && q.to > q.at)
  assert.equal(q.rest, '에 보던 탭 띄워줘')
  assert.equal(parseTimeQuery('한 시간 전 유튜브', T0).at, T0 - 60 * MIN)
  assert.equal(parseTimeQuery('오후 1시 반에 보던 거', T0).at, T0 - 30 * MIN)
  assert.equal(parseTimeQuery('1시에 보던 거', T0).at, T0 - 60 * MIN, '앞뒤 없으면 지나간 오후 1시')
  assert.equal(parseTimeQuery('오전 11시에 본 문서', T0).at, T0 - 3 * 60 * MIN)
  const today = parseTimeQuery('오늘 오래 작업하던 클로드 띄워줘', T0)
  assert.ok(today.longest)
  assert.equal(today.from, new Date(2026, 11, 13).getTime())
  assert.match(today.rest, /클로드/)
  assert.ok(parseTimeQuery('제일 오래 본 영상', T0).longest)
  assert.ok(parseTimeQuery('아까 보던 거', T0).from < T0)
  assert.equal(parseTimeQuery('유튜브 띄워줘', T0), null)
})

test('시간으로 찾기: 그 시각에 보던 것, 오래 본 것', () => {
  const c = clock(T0 - 60 * MIN)
  let saved = []
  const tl = createTimeline({ load: () => [], save: (l) => { saved = l }, now: c.now })
  run(tl, c, claude, 25)   // 13:00~13:25
  run(tl, c, yt, 10)       // 13:25~13:35
  run(tl, c, code, 25)     // 13:35~14:00
  const at30 = searchTimeline(tl.all(), parseTimeQuery('30분 전에 보던 탭', c.now()))
  assert.equal(at30[0].host, 'youtube.com')
  const longest = searchTimeline(tl.all(), parseTimeQuery('오늘 제일 오래 본 거', c.now()))
  assert.equal(longest[0].host, 'claude.ai')
  assert.match(segmentLabel(longest[0], c.now()), /Dati 작업 · claude.ai \(개인\) · \d+분 전까지 25분/)
})

test('시간 표현 뒤 남은 말에서 대상만', () => {
  assert.equal(timelineTarget(parseTimeQuery('30분 전에 보던 탭 띄워줘', T0).rest), '')
  assert.equal(timelineTarget(parseTimeQuery('오늘 오래 작업하던 클로드 띄워줘', T0).rest), '클로드')
  assert.equal(timelineTarget(parseTimeQuery('아까 본 유튜브 다시 열어줘', T0).rest), '유튜브')
  assert.equal(timelineTarget(parseTimeQuery('오후 1시에 보던 깃허브 창 보여줘', T0).rest), '깃허브')
})

test('Dati 자기 창은 기록하지 않고, 예전 기록에 있어도 찾지 않는다', () => {
  const c = clock()
  let saved = []
  const tl = createTimeline({ load: () => [], save: (l) => { saved = l }, now: c.now })
  run(tl, c, code, 2)
  run(tl, c, { app: 'Dati.exe', title: 'Dati', own: true }, 2)   // Dati를 눌러 말 거는 동안
  run(tl, c, code, 2)
  tl.close()
  assert.deepEqual(saved.map((s) => s.app), ['Code.exe'], 'Dati를 건너뛰고 같은 창으로 이어진다')
  const old = [{ key: 'win:dati.exe:Dati', app: 'Dati.exe', title: 'Dati', start: T0 - 6 * MIN, end: T0 - 4 * MIN }]
  assert.equal(searchTimeline(old, parseTimeQuery('5분 전에 보던 창', T0)).length, 0)
})

test('오늘 뭐 했는지 한 줄', () => {
  const c = clock(T0 - 60 * MIN)
  const tl = createTimeline({ load: () => [], save: () => {}, now: c.now })
  run(tl, c, claude, 25)
  run(tl, c, code, 35)
  assert.equal(daySummaryText(tl.all(), c.now()), '오늘은 작업 35분, AI 대화 25분. 오래 본 건 App.jsx - dativus - Visu(35분), Dati 작업(25분).')
})

test('진행 중 구간 중간 보고', () => {
  const c = clock()
  const tl = createTimeline({ load: () => [], save: () => {}, now: c.now })
  run(tl, c, code, 0.1)
  assert.equal(tl.snapshot(), null, '15초 미만은 아직')
  run(tl, c, code, 3)
  const s = tl.snapshot()
  assert.equal(s.app, 'Code.exe')
  assert.ok(s.end - s.start >= 3 * MIN - 5000)
})
