// 할 일을 웹 Dativus와 한 목록으로 맞춘다 (판단만, 서버 부르기는 밖에서 넣어 준다. 시험 있음).
// - 보내는 것은 글과 시각뿐. 그때 보던 창의 제목·주소는 이 PC에만 둔다
// - 서버가 안 되면 이 PC 것으로 계속 쓰고, 다음에 밀린 것(todo_ops)을 보낸다
// - 서버에 없어진 것은 다른 곳에서 끝낸 것이다
const EVERY_MS = 60_000

/**
 * @param {object} d
 * @param {{get:Function,set:Function}} d.store
 * @param {ReturnType<import('./memo.js').createMemos>} d.memos
 * @param {(op:string, id:number|null, body:object)=>Promise<any>} d.api  list | add | done | del | rang
 * @param {()=>boolean} d.on   로그인·설정상 맞춰도 되는지
 */
export function createTodoSync({ store, memos, api, on = () => true, now = Date.now }) {
  let running = null
  let last = 0
  const ops = () => store.get('todo_ops') ?? []
  const setOps = (l) => store.set('todo_ops', l.slice(-200))
  const later = (op) => setOps([...ops(), op])

  /** 이 PC에서 끝냄·지움·울림. 서버에 있는 것이면 줄을 세운다 */
  const done = (m) => { if (m?.sid) later({ op: 'done', sid: m.sid }); poke() }
  const del = (list) => { for (const m of list) if (m.sid) later({ op: 'del', sid: m.sid }); poke() }
  const rang = (m, at) => { if (m?.sid) { later({ op: 'rang', sid: m.sid, at }); poke() } }

  async function once() {
    // 1. 계정이 바뀌었으면 앞 계정의 것을 이 PC에서 뺀다. 밀린 일을 보내기 전에 확인해야 남의 목록을 건드리지 않는다
    let server = await api('list', null, {})
    const owner = store.get('todo_owner')
    if (owner && owner !== server.owner) { memos.dropSynced(); setOps([]) }
    if (owner !== server.owner) store.set('todo_owner', server.owner)

    // 2. 밀린 일. 하나씩 보내고 보낸 것만 지운다. 없는 번호(404)는 이미 끝난 것이다
    let changed = false
    while (ops().length) {
      const [o] = ops()
      try { await api(o.op, o.sid, o.at ? { at: o.at } : {}) }
      catch (e) { if (!/404/.test(String(e?.message ?? e))) throw e }
      setOps(ops().slice(1))
      changed = true
    }
    // 3. 이 PC에만 있는 것을 올린다. 글이 없는 것(창만 적어 둔 것)은 올리지 않는다
    for (const m of memos.all().filter((x) => x.text && !x.sid)) {
      try {
        const r = await api('add', null, { key: m.id, text: m.text, at: m.at ?? null })
        if (!memos.link(m.id, r.id)) later({ op: 'done', sid: r.id })     // 보내는 사이에 끝냈다
        changed = true
      } catch (e) { if (!/400/.test(String(e?.message ?? e))) throw e }     // 서버가 안 받는 글은 이 PC에 둔다
    }
    // 4. 서버 목록으로 맞춘다. 그사이 이 PC에서 끝낸 것은 되살리지 않는다
    if (changed) server = await api('list', null, {})
    const gone = new Set(ops().map((o) => (o.op === 'rang' ? null : o.sid)))
    memos.adopt(server.items.filter((i) => !gone.has(i.id)))
    last = ops().length ? 0 : now()      // 맞추는 사이에 새 일이 생겼으면 곧 다시
  }

  /** 지금 맞추기. 실패해도 조용히 (다음 번에 다시) */
  function sync() {
    if (!on()) return Promise.resolve(false)
    running ??= once().then(() => true, () => false).finally(() => { running = null })
    return running
  }
  const poke = () => { last = 0 }
  /** 5초마다 불린다 */
  function tick() {
    if (running || now() - last < EVERY_MS) return
    last = now()             // 실패해도 1분 뒤에 다시
    sync()
  }
  return { sync, tick, poke, done, del, rang }
}
