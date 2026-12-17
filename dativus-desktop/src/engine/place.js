// 무엇을 머리 위 말풍선에, 무엇을 큰 답변 창에 보일지. 그리고 답변 창에 쌓이는 대화(feed).
// 카드의 버튼이 하는 일(run)은 Dati 창에만 있다. 다른 창에는 이름만 보내고, 눌렀다는 말을 돌려받아 여기서 실행한다.

/** 말풍선에 담기 어려운 글인지: 길거나, 코드·표·제목이 있거나 */
export const isLong = (t) => !!t && (t.length > 140 || t.split('\n').length > 5 || /```|^\s*#{1,4}\s|^\s*\|.*\|/m.test(t))

/** 'bubble' | 'panel'. 카드에 where가 있으면 그대로 */
export function whereCard(c) {
  return c.where ?? (c.tall || isLong(c.note) || c.items?.length > 6 || c.items?.some((i) => i.body) ? 'panel' : 'bubble')
}

/** 말풍선은 글자만: 마크다운 기호를 뗀다 */
export const plainText = (t) => (t || '').replace(/\*\*(.+?)\*\*/g, '$1').replace(/`([^`\n]+)`/g, '$1').trim()

const buttons = (list) => list?.map(({ label, main, copy }) => ({ label, main: !!main, copy }))
/** 다른 창으로 보낼 모습. 답변 창에서는 카드를 닫기만 하는 버튼(dismiss)이 필요 없다 */
export function viewCard(c, inPanel = false) {
  return {
    title: c.title, note: c.note || '', pick: !!c.pick,
    items: c.items?.map((i) => ({ id: i.id, label: i.label, sub: i.sub || '', body: i.body || '', actions: buttons(i.actions) })),
    actions: buttons(c.actions?.filter((a) => !(inPanel && a.dismiss))),
  }
}
/** 누른 버튼을 찾아 실행. 그 사이 카드가 바뀌어 없어졌으면 아무 일도 하지 않는다 */
export function runCard(c, { item, label, picked }) {
  const list = item == null ? c?.actions : c?.items?.find((i) => i.id === item)?.actions
  list?.find((a) => a.label === label)?.run?.(picked ?? [])
}

/** 답변 창의 대화. 이 PC 메모리에만 두고, Dati를 끄면 사라진다 */
export function createFeed({ onChange = () => {}, keep = 30 } = {}) {
  let list = []
  let seq = 0
  const set = (next) => { list = next.slice(-keep); onChange() }
  return {
    /** 물어본 말. 답은 answer로 채운다 */
    ask(q) { const id = ++seq; set([...list, { id, q, text: null }]); return id },
    answer(id, text) { set(list.map((e) => (e.id === id ? { ...e, text } : e))) },
    /** 답할 것이 없었던 물음: 물어본 말만 남긴다 */
    settle(id, text) { if (list.some((e) => e.id === id && e.text == null)) this.answer(id, list.at(-1).id === id ? text : '') },
    /** 같은 key의 카드(할 일 목록 등)는 하나만. 마지막 것이면 그 자리에서 바뀐다 */
    card(card) {
      const last = list.at(-1)
      if (card.key && last?.card?.key === card.key) { set([...list.slice(0, -1), { ...last, card }]); return last.id }
      const id = ++seq
      set([...list.filter((e) => !card.key || e.card?.key !== card.key), { id, card }])
      return id
    },
    drop(key) { if (list.some((e) => e.card?.key === key)) set(list.filter((e) => e.card?.key !== key)) },
    has: (key) => list.some((e) => e.card?.key === key),
    run(id, what) { runCard(list.find((e) => e.id === id)?.card, what) },
    clear() { set([]) },
    view: () => list.map((e) => (e.card ? { id: e.id, card: viewCard(e.card, true) } : e)),
  }
}
