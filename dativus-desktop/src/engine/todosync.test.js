import test from 'node:test'
import assert from 'node:assert/strict'
import { memoryStore } from './engine.js'
import { createMemos, memoLabel } from './memo.js'
import { createTodoSync } from './todosync.js'
import { localCommand } from './commands.js'

const MIN = 60_000
const T0 = new Date(2026, 11, 24, 10, 0).getTime()

/** 서버 흉내: main.py의 /assistant/sync/todos와 같은 약속 */
function fakeServer() {
  const s = { owner: 'me', items: [], n: 0, down: false, calls: [], keys: new Map(), hook: null }
  s.put = (o) => { const i = { id: ++s.n, at: null, timed: false, repeat: '', rang: false, ...o }; s.items.push(i); return i }
  s.api = async (op, id, body) => {
    s.calls.push(op)
    if (s.down) throw new Error('error sending request')
    if (op === 'list') return { owner: s.owner, items: s.items.map((i) => ({ ...i })) }
    if (op === 'add') {
      s.hook?.()
      if (!s.keys.has(body.key)) s.keys.set(body.key, s.put({ text: body.text, at: body.at, timed: !!body.at }).id)
      s.sent = body
      return { id: s.keys.get(body.key) }
    }
    const i = s.items.find((x) => x.id === id)
    if (!i) throw new Error('Dativus 404 Not Found')
    if (op === 'rang') { if (i.repeat) i.at += 24 * 60 * MIN; else i.rang = true }
    else s.items = s.items.filter((x) => x !== i)
    return {}
  }
  return s
}
function setup(server = fakeServer(), store = memoryStore()) {
  const c = { t: T0, server, store }
  c.memos = createMemos({ store, now: () => c.t })
  c.sync = createTodoSync({ store, memos: c.memos, api: server.api, now: () => c.t })
  c.texts = () => c.memos.all().map((m) => m.text)
  return c
}

test('PC에 적은 것은 올라가고, 웹에 적은 것은 내려온다. 창 정보는 보내지 않는다', async () => {
  const c = setup()
  c.memos.add('이력서 고치기', { app: 'chrome', title: '비밀 문서', url: 'https://secret.example/a' })
  c.memos.add('', { app: 'Code', title: '글 없이 창만' })
  c.server.put({ text: '우유 사기' })
  assert.equal(await c.sync.sync(), true)
  assert.deepEqual(c.server.items.map((i) => i.text), ['우유 사기', '이력서 고치기'])
  assert.deepEqual(Object.keys(c.server.sent).sort(), ['at', 'key', 'text'])
  assert.ok(!JSON.stringify(c.server.items).includes('secret'))
  assert.deepEqual(c.texts().sort(), ['', '우유 사기', '이력서 고치기'])
  assert.equal(c.memos.all().find((m) => m.text === '이력서 고치기').win.title, '비밀 문서', '창은 이 PC에 남는다')
  await c.sync.sync()
  assert.equal(c.server.items.length, 2, '다시 맞춰도 늘지 않는다')
  assert.equal(c.memos.all().length, 3)
})

test('한쪽에서 끝내면 다른 쪽에서도 사라진다', async () => {
  const c = setup()
  c.server.put({ text: '빨래' }); c.server.put({ text: '청소' })
  await c.sync.sync()
  const m = c.memos.all().find((x) => x.text === '빨래')
  c.memos.remove(m.id); c.sync.done(m)
  await c.sync.sync()
  assert.deepEqual(c.server.items.map((i) => i.text), ['청소'])
  c.server.items = []
  await c.sync.sync()
  assert.deepEqual(c.texts(), [])
})

test('끊긴 동안에도 쓰고, 이어지면 밀린 것을 맞춘다', async () => {
  const c = setup()
  c.server.put({ text: '빨래' })
  await c.sync.sync()
  c.server.down = true
  const m = c.memos.all()[0]
  c.memos.remove(m.id); c.sync.done(m)
  c.memos.remind('회의', T0 + 60 * MIN)
  assert.equal(await c.sync.sync(), false)
  assert.deepEqual(c.texts(), ['회의'])
  c.server.down = false
  assert.equal(await c.sync.sync(), true)
  assert.deepEqual(c.server.items.map((i) => [i.text, i.timed]), [['회의', true]])
  assert.deepEqual(c.texts(), ['회의'], '끝낸 빨래가 되살아나지 않는다')
})

test('답을 못 받아 다시 보내도 한 번만 들어간다', async () => {
  const c = setup()
  c.memos.add('보고서', null)
  const real = c.server.api
  let lost = true
  const sync = createTodoSync({ store: c.store, memos: c.memos, now: () => c.t, api: async (...a) => { const r = await real(...a); if (a[0] === 'add' && lost) { lost = false; throw new Error('timeout') } return r } })
  assert.equal(await sync.sync(), false)
  assert.equal(await sync.sync(), true)
  assert.equal(c.server.items.length, 1)
  assert.equal(c.memos.all().length, 1)
})

test('올리는 사이에 끝낸 것은 서버에서도 끝낸다', async () => {
  const c = setup()
  const m = c.memos.add('금방 끝난 일', null)
  c.server.hook = () => c.memos.remove(m.id)
  await c.sync.sync(); await c.sync.sync()
  assert.equal(c.server.items.length, 0)
  assert.equal(c.memos.all().length, 0)
})

test('알림: 데스크톱이 울리면 서버에 알리고, 끝낼 때까지 목록에 남는다. 두 번 울리지 않는다', async () => {
  const c = setup()
  c.server.put({ text: '팀 회의', at: T0 + 60 * MIN, timed: true })
  await c.sync.sync()
  c.t = T0 + 50 * MIN
  assert.equal(c.memos.due().early, true, '웹에서 적은 회의도 10분 전에')
  c.t = T0 + 60 * MIN
  const d = c.memos.due()
  assert.equal(d.early, false)
  c.sync.rang(d.memo, d.memo.at)
  await c.sync.sync()
  assert.equal(c.server.items[0].rang, true)
  assert.equal(c.memos.due(), null)
  assert.equal(c.memos.all().length, 1)
})

test('웹이 이미 울린 것은 켰을 때 또 울리지 않는다', async () => {
  const c = setup()
  c.server.put({ text: '약', at: T0 - 60 * MIN, timed: true, rang: true })
  c.server.put({ text: '못 울린 것', at: T0 - 30 * MIN, timed: true })
  await c.sync.sync()
  assert.equal(c.memos.due().memo.text, '못 울린 것')
  assert.equal(c.memos.due(), null)
})

test('되풀이 알림은 울린 뒤 다음 시각으로 내려온다', async () => {
  const c = setup()
  c.server.put({ text: '약', at: T0 + MIN, timed: true, repeat: 'day' })
  await c.sync.sync()
  c.t = T0 + MIN
  const d = c.memos.due(); c.sync.rang(d.memo, d.memo.at)
  await c.sync.sync()
  assert.equal(c.memos.due(), null)
  assert.match(memoLabel(c.memos.all()[0]), /^매일 12\/25 /)
  c.t += 24 * 60 * MIN
  assert.equal(c.memos.due().memo.text, '약')
})

test('계정이 바뀌면 앞 사람 것을 빼고, 밀린 일도 보내지 않는다', async () => {
  const c = setup()
  c.server.put({ text: '앞 사람 일' })
  await c.sync.sync()
  c.sync.done(c.memos.all()[0])
  c.server.owner = 'other'; c.server.items = []; c.server.put({ text: '새 사람 일' })
  c.server.items[0].id = 1                       // 번호가 우연히 같아도
  await c.sync.sync()
  assert.deepEqual(c.texts(), ['새 사람 일'])
  assert.equal(c.server.items.length, 1)
})

test('꺼 두면 아무것도 부르지 않고, 켜 두면 1분에 한 번', async () => {
  const c = setup()
  const off = createTodoSync({ store: c.store, memos: c.memos, api: c.server.api, on: () => false })
  assert.equal(await off.sync(), false)
  assert.equal(c.server.calls.length, 0)
  c.sync.tick(); await c.sync.sync()
  const n = c.server.calls.length
  c.t += 5_000; c.sync.tick()
  assert.equal(c.server.calls.length, n)
  c.sync.poke(); c.sync.tick(); await c.sync.sync()
  assert.ok(c.server.calls.length > n)
})

test('요일·날짜·되풀이는 서버가 읽고, 내일 3시는 낮이다', () => {
  for (const q of ['금요일 3시에 회의 알려줘', '매일 아침 9시에 약 먹으라고 알려줘', '1월 3일 저녁 7시에 모임 알려줘', '모레 2시에 치과 알려줘']) assert.equal(localCommand(q, T0), null, q)
  assert.equal(new Date(localCommand('내일 3시에 회의 알려줘', T0).at).getHours(), 15)
  assert.equal(new Date(localCommand('내일 오전 3시에 깨워줘', T0).at).getHours(), 3)
  assert.equal(localCommand('3시에 회의 알려줘', T0).type, 'remind')
})
