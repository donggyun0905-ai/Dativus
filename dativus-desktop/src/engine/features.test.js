import { GUIDE } from './guide.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { memoryStore } from './engine.js'
import { createFocus } from './focus.js'
import { createMemos } from './memo.js'
import { resumeItems } from './resume.js'
import { weekly, weeklyDue } from './weekly.js'
import { briefing } from './briefing.js'
import { chooseSites, compareLines, createResearch, findResearch, pickSites } from './research.js'
import { createMood, createGrowth } from './mood.js'
import { createResourceWatch } from './resource.js'
import { CHOICES, errorLines, maskSecrets, buildPrompt, numbersChanged, translateStyle } from './assist.js'
import { TOOLS, localCommand, isPastLookup } from './commands.js'
import { createTimeline, keepUrl, matchWords, parseTimeQuery, searchTimeline } from './timeline.js'

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR
const at = (d, h, m = 0) => new Date(2026, 11, d, h, m).getTime()   // 2026-12-15는 화요일

test('집중: 영상이면 3분에 한 번 삐지고, 끝나면 쉬는 시간, 그다음 다시', () => {
  let t = at(15, 10)
  const f = createFocus({ store: memoryStore(), now: () => t })
  f.start(50)
  assert.equal(f.tick('video', 10), null, '잠깐은 봐준다')
  assert.equal(f.tick('video', 25).type, 'warn')
  t += MIN
  assert.equal(f.tick('video', 85), null)
  t += 3 * MIN
  assert.equal(f.tick('game', 30).type, 'warn')
  assert.equal(f.tick('work', 999), null)
  t = at(15, 10, 50)
  assert.deepEqual(f.tick('work'), { type: 'done', min: 50, warned: 2, late: false })
  assert.equal(f.tick('video', 999), null, '쉬는 시간에는 안 삐진다')
  t += 10 * MIN
  assert.equal(f.tick('work').type, 'break_over')
  assert.equal(f.get(), null)
})

test('집중: 꺼져 있다가 한참 뒤 켜면 늦었다고만 하고 쉬는 시간은 없다', () => {
  let t = at(15, 10)
  const store = memoryStore()
  createFocus({ store, now: () => t }).start(50)
  t += 5 * HOUR
  const f = createFocus({ store, now: () => t })
  assert.equal(f.tick('work').late, true)
  assert.equal(f.get(), null)
})

test('메모: 떠났다가 그 창에 돌아올 때만, 한 시간에 한 번', () => {
  let t = at(15, 10)
  const m = createMemos({ store: memoryStore(), now: () => t })
  const pr = { app: 'chrome', title: '(3) PR 22', url: 'https://github.com/a/b/pull/22' }
  m.add('리뷰', pr)
  assert.equal(m.onWindow(pr), null, '적은 직후')
  m.onWindow({ app: 'Code', title: 'x' })
  assert.equal(m.onWindow({ ...pr, title: 'PR 22', url: pr.url + '#top' }).text, '리뷰')
  m.onWindow(null)
  assert.equal(m.onWindow(pr), null)
  t += 61 * MIN
  m.onWindow(null)
  assert.equal(m.onWindow(pr).text, '리뷰')
  assert.equal(m.onWindow({ ...pr, url: 'https://github.com/a/b/pull/23' }), null)
})

test('알림: 회의는 10분 전에도, 제시간에 한 번 울리고 지워진다', () => {
  let t = at(15, 14)
  const m = createMemos({ store: memoryStore(), now: () => t })
  m.remind('팀 회의', at(15, 15))
  assert.equal(m.due(), null)
  t = at(15, 14, 50)
  assert.equal(m.due().early, true)
  assert.equal(m.due(), null)
  t = at(15, 15)
  assert.equal(m.due().early, false)
  assert.equal(m.due(), null)
  assert.equal(m.all().length, 0)
})

test('이어하기: 어제 마지막에 보던 것만. 게임·못 여는 것·오늘 것은 뺀다', () => {
  const seg = (o) => ({ key: o.title, app: 'chrome', host: '', category: 'work', tab: null, ...o })
  const list = resumeItems([
    seg({ title: '아침 글', url: 'https://old.com/', tab: {}, start: at(14, 9), end: at(14, 9, 30) }),
    seg({ title: 'PR', url: 'https://g.com/1#a', tab: {}, start: at(14, 22, 5), end: at(14, 22, 10) }),
    seg({ title: 'PR', url: 'https://g.com/1#b', tab: {}, start: at(14, 22, 30), end: at(14, 22, 40) }),
    seg({ title: '게임', app: 'cs2', category: 'game', path: 'D:\\g\\cs2.exe', start: at(14, 23), end: at(14, 23, 50) }),
    seg({ title: '코드', app: 'Code', path: 'C:\\a\\Code.exe', start: at(14, 23, 50), end: at(15, 1) }),
    seg({ title: '스토어앱', app: 'Claude', path: 'C:\\Program Files\\WindowsApps\\x\\Claude.exe', start: at(15, 0), end: at(15, 1) }),
    seg({ title: '확장 없는 크롬', path: 'C:\\c\\chrome.exe', start: at(15, 0), end: at(15, 1) }),
    seg({ title: '오늘', url: 'https://t.com/', tab: {}, start: at(15, 8), end: at(15, 9) }),
  ], at(15, 9, 30))
  assert.deepEqual(list.map((x) => x.title), ['코드', 'PR'])
  assert.equal(list[1].seconds, 900)
  assert.deepEqual(resumeItems([], at(15, 9)), [])
})

test('주간 회고: 제일 오래 붙잡은 일, 금요일 저녁 한 번', () => {
  const s = [
    { key: 'a', app: 'Code', title: 'Dati', category: 'work', start: at(14, 9), end: at(14, 12) },
    { key: 'b', app: 'Code', title: 'Dati', category: 'work', start: at(15, 9), end: at(15, 10) },
    { key: 'c', app: 'chrome', title: '영상', category: 'video', start: at(13, 9), end: at(13, 19) },
    { key: 'd', app: 'Code', title: '옛날', category: 'work', start: at(1, 9), end: at(1, 19) },
  ]
  const w = weekly(s, at(15, 20))
  assert.deepEqual(w.top, [{ title: 'Dati', seconds: 4 * 3600 }])
  assert.equal(w.rest, 10 * 3600)
  assert.equal(w.bestDay.day, '12/14(월)')
  const st = memoryStore()
  assert.equal(weeklyDue(st, at(17, 19)), false)
  assert.equal(weeklyDue(st, at(18, 17)), false)
  assert.equal(weeklyDue(st, at(18, 18)), true)
  assert.equal(weeklyDue(st, at(18, 19)), false)
})

test('기분: 하루에 올릴 수 있는 만큼만, 오래 안 보면 슬퍼진다', () => {
  let t = at(1, 10)
  const m = createMood({ store: memoryStore(), now: () => t })
  for (let i = 0; i < 100; i++) m.event('pat')
  assert.equal(m.score(), 80)
  assert.equal(m.level(), 'happy')
  t += 7 * DAY
  assert.equal(m.score(), 20)
  assert.equal(m.level(), 'sad')
  m.event('pat')
  assert.equal(m.score(), 21)
})

test('성장: 예전 기록을 인정하고, 새 단계는 한 번만 알린다', () => {
  const st = memoryStore({ 'activity:2026-12-14': { work: 4 * 3600, other: 3590 } })
  const g = createGrowth({ store: st, now: () => at(15, 10) })
  assert.equal(g.info().hours, 4)
  assert.equal(g.tick(60).name, '아는 사이')
  assert.equal(g.tick(5), null)
  assert.equal(g.lines().length, 4)
})

test('자원: 잠깐 튀면 조용, 1분 이어지면 한 번', () => {
  let t = 1_000_000
  const w = createResourceWatch({ now: () => t })
  const hi = { cpu: 97, mem: 50, topCpu: { name: 'java', cpu: 80 } }
  assert.equal(w.tick(hi), null)
  t += 30_000
  w.tick({ cpu: 10, mem: 50 })
  t += 40_000
  assert.equal(w.tick(hi), null)
  t += 60_000
  assert.match(w.tick(hi).text, /java/)
  t += 10_000
  assert.equal(w.tick(hi), null)
})

test('오류 글 고르기와 비밀값 가리기', () => {
  assert.equal(errorLines('파일 열기\n$ npm run dev\nError: Cannot find module x\n  at main.js:3\n다른 창 글\n끝'),
    '$ npm run dev\nError: Cannot find module x\nat main.js:3')
  assert.equal(errorLines('평범한 글\n날씨 맑음'), '')
  assert.doesNotMatch(maskSecrets('password=abc1 ghp_abcdefghijklmnop1234 eyJhbGciOi.eyJzdWIi.abc'), /abc1|ghp_|eyJ/)
  for (const c of CHOICES) assert.match(buildPrompt(c, '본문'), /^아래 글을 (?!undefined).*<글>\n본문/s, c.label)
  assert.deepEqual(CHOICES.map((c) => c.style), ['', '영어', '한국어', '일본어', '존댓말', '반말', '업무용', '맞춤법'])   // 서버와 같은 이름
  assert.equal(translateStyle('Docker로 배포했어요'), '영어')
  assert.equal(translateStyle('Please read the docs'), '한국어')
})

test('모델이 시간·숫자를 바꾸면 알아챈다', () => {
  const polite = { task: 'rewrite', style: '존댓말' }
  const changed = (a, b, j = polite) => numbersChanged(a, b, j)
  assert.ok(changed('내일 회의는 세시야', '내일 회의는 오후 두 시이십니다.'))
  assert.ok(changed('내일 회의는 세시야', '내일 회의 14시입니다.'))
  assert.ok(changed('3개 보내줘', '보내 주세요'), '사라져도')
  assert.ok(!changed('내일 회의는 세시야', '내일 회의는 3시입니다.'))
  assert.ok(!changed('오후 3시', '15시'))
  assert.ok(!changed('다섯시까지 3개 보내면 돼', '다섯 시까지 세 개를 보내 주시면 됩니다.'))
  assert.ok(!changed('한번 시작해 보자', '한 번 시작해 봅시다'))
  assert.ok(!changed('1,200원이고 세 시에 봐', '세 줄 요약: 1200원', { task: 'summary' }), '요약은 빠질 수 있다')
  assert.ok(!changed('회의는 세 시', 'The meeting is at three', { task: 'rewrite', style: '영어' }))
})

test('말 알아듣기', () => {
  const t = at(15, 14)
  const cmd = (q) => localCommand(q, t)
  assert.deepEqual(cmd('50분 집중'), { type: 'focus_start', min: 50 })
  assert.deepEqual(cmd('한 시간 반 집중할게'), { type: 'focus_start', min: 90 })
  assert.deepEqual(cmd('집중 시작'), { type: 'focus_start', min: null })
  assert.deepEqual(cmd('집중 그만'), { type: 'focus_stop' })
  assert.deepEqual(cmd('이거 나중에 해야 돼'), { type: 'memo_add', text: '' })
  assert.deepEqual(cmd('이거 나중에 리뷰해야 돼'), { type: 'memo_add', text: '리뷰해야 돼' })
  assert.deepEqual(cmd('할 일: 이력서 고치기'), { type: 'memo_add', text: '이력서 고치기' })
  assert.deepEqual(cmd('할 일 보여줘'), { type: 'memo_list' })
  assert.deepEqual(cmd('30분 뒤에 빨래 알려줘'), { type: 'remind', at: t + 30 * MIN, text: '빨래' })
  assert.deepEqual(cmd('3시에 팀 회의 알려줘'), { type: 'remind', at: at(15, 15), text: '팀 회의' })
  assert.equal(cmd('내일 오전 9시에 회의 알려줘').at, at(16, 9))
  assert.equal(cmd('오전 9시에 회의 알려줘').at, at(16, 9), '지난 시각이면 내일')
  assert.equal(cmd('어제 하던 거 이어서 열어줘').type, 'resume')
  assert.equal(cmd('이번 주 뭐 했어?').type, 'weekly')
  assert.equal(cmd('이 오류 봐줘').type, 'error_help')
  assert.deepEqual(cmd('복사한 글 번역해줘'), { type: 'clip', task: 'rewrite', style: 'auto' })
  assert.deepEqual(cmd('복사한 글 일본어로 번역해줘'), { type: 'clip', task: 'rewrite', style: '일본어' })
  assert.deepEqual(cmd('복사한 글 맞춤법 고쳐줘'), { type: 'clip', task: 'rewrite', style: '맞춤법' })
  assert.deepEqual(cmd('복사한 글 정리해줘'), { type: 'clip', task: 'summary', style: '' })
  assert.deepEqual(cmd('복사한 글'), { type: 'clip', task: null, style: '' })
  assert.equal(cmd('이 글 요약해줘').type, 'summarize')
  assert.equal(cmd('다운로드 폴더 정리해줘').type, 'downloads')
  assert.equal(cmd('컴퓨터 왜 이렇게 느려').type, 'resource')
  // 평범한 말은 가로채지 않는다
  for (const q of ['집중력을 높이는 방법 알려줘', '파이썬 오류 처리 방법 설명해줘', '저장 버튼 찾아줘', '유튜브 띄워줘', '나중에 뭐 먹지?',
    '메모리 구조가 뭐야', '자바 3시간 만에 배우는 법 알려줘', '오늘 뭐 했어?', '요약 잘하는 법']) assert.equal(cmd(q), null, q)
})

test('지난 기록 찾기: 지난주에 본 도커 글', () => {
  const t = at(15, 14)
  assert.ok(isPastLookup('지난주에 본 도커 글'))
  assert.ok(isPastLookup('어제 보던 문서 열어줘'))
  assert.ok(!isPastLookup('어제 본 영화 감상문 써줘'))
  assert.ok(!isPastLookup('본론만 말해'))
  const seg = (title, d) => ({ key: title, app: 'chrome', host: 'x.com', title, start: at(d, 9), end: at(d, 10) })
  const found = searchTimeline([seg('도커 컴포즈 정리', 10), seg('파이썬', 12)], parseTimeQuery('지난주에 본 도커 글', t))
  assert.deepEqual(matchWords(found, '도커 글').map((g) => g.title), ['도커 컴포즈 정리'])
  assert.equal(parseTimeQuery('그저께 본 글', t).from, at(13, 0))
  assert.equal(parseTimeQuery('3일 전에 본 글', t).from, at(12, 0))
})

test('주소: 로그인·열쇠가 든 주소는 남기지 않고, 다른 사이트로 가면 새 구간', () => {
  assert.equal(keepUrl('https://a.com/b?x=1'), 'https://a.com/b?x=1')
  for (const u of ['https://a.com/cb?token=1', 'https://accounts.google.com/x', 'chrome://settings', 'https://a.com/login', '']) assert.equal(keepUrl(u), '', u)
  let t = at(15, 10)
  const closed = []
  const tl = createTimeline({ load: () => [], save: () => {}, now: () => t, onClose: (s) => closed.push(s) })
  const tab = (url) => ({ app: 'chrome', title: 'x', tab: { client: 1, tabId: 1, windowId: 1, url, title: 'x' } })
  tl.observe(tab('https://youtube.com/1'))
  t += 20_000
  tl.observe(tab('https://youtube.com/1'))
  tl.observe(tab('https://github.com/1'))
  t += 20_000
  tl.observe(tab('https://github.com/2'))
  assert.equal(tl.latest().url, 'https://github.com/2')
  tl.close()
  assert.deepEqual(closed.map((s) => s.host), ['youtube.com', 'github.com'])
})

test('아침 브리핑: 지난번 한 일, 오늘 할 일, 먼저 할 것', () => {
  const seg = (o) => ({ key: o.title, app: 'chrome', host: '', category: 'work', tab: null, ...o })
  const segs = [
    seg({ title: 'PR', url: 'https://g.com/1', tab: {}, start: at(14, 21), end: at(14, 21, 30) }),
    seg({ title: '코드', app: 'Code', path: 'C:\\a\\Code.exe', start: at(14, 22), end: at(14, 23, 30) }),
    seg({ title: '영상', category: 'video', url: 'https://y.com/1', tab: {}, start: at(14, 23, 30), end: at(15, 0, 10) }),
    seg({ title: '오늘 것', url: 'https://t.com/', tab: {}, start: at(15, 8), end: at(15, 8, 30) }),
  ]
  const memos = [{ id: '1', text: '이력서' }, { id: '2', text: '회의', at: at(15, 15) }, { id: '3', text: '내일 일', at: at(16, 15) }]
  const b = briefing(segs, memos, at(15, 9), [{ topic: '도커', at: at(14, 22) }])
  assert.equal(b.title, '좋은 아침!')
  assert.equal(b.last, '어제: 작업 2시간, 영상·게임 40분\n제일 오래 한 일은 코드 (1시간 30분)\n조사한 것: 도커')
  assert.deepEqual(b.todos.map((m) => m.id), ['2', '1'])
  assert.equal(b.next.title, '코드')
  assert.equal(b.suggestion, '어제 하던 코드부터 어때?')
  assert.match(briefing(segs, memos, at(15, 14, 20)).suggestion, /회의 먼저/)
  assert.match(briefing(segs, [], at(18, 9)).last, /^12\/15\(화\): /)
  assert.equal(briefing([], [], at(15, 9)), null)
})

test('자료 조사: 사이트 고르기, 기억, 다시 찾기', () => {
  const r = pickSites([
    { title: 'a', url: 'https://www.a.com/1' }, { title: 'a2', url: 'https://a.com/2' }, { title: 'yt', url: 'https://www.youtube.com/x' },
    { title: 'pdf', url: 'https://b.com/x.pdf' }, { title: 'js', url: 'javascript:1' }, { title: 'x 아님', url: 'https://netflix.com/x' },
  ])
  assert.deepEqual(r.map((s) => s.host), ['a.com', 'netflix.com'])
  assert.deepEqual(chooseSites([{ id: 1, text: '' }, { id: 2, text: 'x'.repeat(300) }, { id: 3, text: 'x'.repeat(300) }], 2).map((p) => p.id), [2, 3])
  let t = at(5, 10)
  const s = createResearch({ store: memoryStore(), now: () => t })
  const site = [{ title: '브리지 네트워크', url: 'https://a.com', host: 'a.com', text: '본문은 저장하지 않는다' }]
  s.add('도커 네트워크', site, '')
  t = at(14, 10); s.add('리액트 훅', site, ''); t++; s.add('도커 볼륨', site, '')
  assert.equal(s.all()[0].sites[0].text, undefined)
  const find = (q) => findResearch(s.all(), q, at(15, 10)).map((x) => x.topic)
  assert.deepEqual(find('지난주에 조사한 도커 자료'), ['도커 볼륨', '도커 네트워크'])
  assert.deepEqual(find('어제 조사한 도커 자료 보여줘'), ['도커 볼륨'])
  assert.deepEqual(find('조사한 거 보여줘'), ['도커 볼륨', '리액트 훅', '도커 네트워크'])
  assert.deepEqual(find('조사한 파이썬 자료'), [])
})

test('자료 조사: 다른 점은 요약에 있는 줄에서만 고른다', () => {
  const sites = [{ host: 'a.com', summary: '- 가\n- 나\n(숫자는 원문에서 확인해)' }, { host: 'b.com', summary: '- 다\n- 라' }]
  assert.equal(compareLines('1: b\n2: a', sites), 'a.com: 나\nb.com: 다')
  assert.equal(compareLines('고른 줄\n1번: B\n[2번 글]: a) 다', sites), 'a.com: 나\nb.com: 다')
  assert.equal(compareLines('1: a\n1: b', sites), '', '같은 번호가 두 번')
  assert.equal(compareLines('1: a', sites), '', '빠진 번호')
  assert.equal(compareLines('1: c\n2: a', sites), '', '없는 줄')
  assert.equal(compareLines(null, sites), '')
})

test('조사·브리핑 말 알아듣기', () => {
  const topic = (q) => { const c = localCommand(q); return c?.type === 'research' ? c.topic : c?.type ?? null }
  assert.equal(topic('도커 네트워크 자료 조사해줘'), '도커 네트워크')
  assert.equal(topic('도커 볼륨을 조사해줘'), '도커 볼륨')
  assert.equal(topic('제주 마을 조사해줘'), '제주 마을')
  assert.equal(topic('카프카에 대해 조사해 줘'), '카프카')
  assert.equal(topic('카프카 관련 자료 찾아줘'), '카프카')
  assert.equal(topic('인터넷에서 노트북 추천 찾아줘'), '노트북 추천')
  assert.equal(topic('자료 조사해줘'), '')
  assert.equal(topic('지난주에 조사한 도커 자료'), 'research_list')
  assert.equal(topic('조사한 거 보여줘'), 'research_list')
  assert.equal(topic('오늘 뭐 할까?'), 'briefing')
  assert.equal(topic('오늘 뭐부터 하지'), 'briefing')
  for (const q of ['오늘 뭐 했어?', '저장 버튼 찾아줘', '어제 보던 자료 찾아줘', '경찰이 조사한 사건이 뭐야?', '여론 조사가 뭐야?', '오늘 뭐 하는 날이야?']) assert.equal(topic(q), null, q)
})

test('도와줘 버튼과 설명서 제목을 그대로 말해도 그 기능이 된다 (서버로 안 보낸다)', () => {
  for (const [name, c] of TOOLS) assert.deepEqual(localCommand(name), c, name)
  for (const i of GUIDE.flatMap((g) => g.items)) if (i.cmd) assert.equal(localCommand(i.title)?.type, i.cmd.type, i.title)
  assert.equal(localCommand('할일 보기!')?.type, 'memo_list')
})
