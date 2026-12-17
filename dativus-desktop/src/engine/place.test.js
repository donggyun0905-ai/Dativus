import test from 'node:test'
import assert from 'node:assert/strict'
import { createFeed, isLong, plainText, runCard, viewCard, whereCard } from './place.js'
import { pickKeep } from './research.js'

test('짧은 말은 말풍선, 긴 글·코드·표·본문 있는 목록은 답변 창', () => {
  assert.ok(!isLong('응, 좋아!') && !isLong('') && !isLong(null))
  assert.ok(isLong('가'.repeat(141)) && isLong('a\nb\nc\nd\ne\nf') && isLong('```js\n1\n```') && isLong('| a | b |'))
  assert.equal(whereCard({ title: 't', note: '짧아' }), 'bubble')
  assert.equal(whereCard({ title: 't', items: [{ id: 1, label: 'a', body: '요약' }] }), 'panel')
  assert.equal(whereCard({ title: 't', items: Array(7).fill({ id: 1, label: 'a' }) }), 'panel')
  assert.equal(whereCard({ title: 't', where: 'bubble', note: '가'.repeat(500) }), 'bubble')
  assert.equal(plainText('**굵게** `코드` a*b'), '굵게 코드 a*b')
})

test('다른 창에는 버튼 이름만 보내고, 누르면 여기서 실행한다', () => {
  const hit = []
  const c = { title: 't', items: [{ id: 'x', label: 'a', actions: [{ label: '끝', run: () => hit.push('x') }] }], actions: [{ label: '옮기기', main: true, run: (p) => hit.push(p) }, { label: '닫기', dismiss: true, run: () => hit.push('닫기') }] }
  assert.deepEqual(JSON.parse(JSON.stringify(viewCard(c, true))).actions, [{ label: '옮기기', main: true }])
  assert.equal(viewCard(c).actions.length, 2)
  runCard(c, { item: 'x', label: '끝' }); runCard(c, { label: '옮기기', picked: ['f'] }); runCard(c, { item: '없음', label: '끝' }); runCard(null, { label: 'a' })
  assert.deepEqual(hit, ['x', ['f']])
})

test('대화: 답 채우기, 같은 목록은 하나만, 너무 길면 앞부터 버림', () => {
  let n = 0
  const f = createFeed({ onChange: () => n++, keep: 4 })
  const a = f.ask('질문')
  assert.equal(f.view()[0].text, null)
  f.answer(a, '답'); f.settle(a, '덮으면 안 됨')
  assert.equal(f.view()[0].text, '답')
  const b = f.ask('할 일 보기')
  f.card({ key: 'memos', title: '할 일 2' })
  f.settle(b, '마지막이 아니면 카드가 답이다')
  assert.equal(f.view()[1].text, '')
  const id = f.card({ key: 'memos', title: '할 일 1' })
  assert.deepEqual(f.view().filter((e) => e.card).map((e) => [e.id, e.card.title]), [[id, '할 일 1']])
  f.ask('1'); f.card({ key: 'memos', title: '새로' })
  assert.equal(f.view().filter((e) => e.card).length, 1)
  f.drop('memos'); assert.ok(!f.has('memos'))
  f.ask('2'); f.ask('3'); f.ask('4')
  assert.equal(f.view().length, 4)
  assert.ok(n > 8)
})

test('조사 끝나고 남길 사이트: 정리가 됐고 주제와 맞는 것부터', () => {
  const s = (url, title, summary) => ({ url, title, summary })
  const sites = [s('a', '광고 모음', ''), s('b', '파이썬 입문', '- 변수'), s('c', '도커 네트워크 정리', '- 도커 네트워크는 브리지'), s('d', '도커 설치', '- 도커를 깐다')]
  assert.deepEqual(pickKeep('도커 네트워크', sites, 2), ['c', 'd'])
  assert.deepEqual(pickKeep('도커 네트워크', sites, 9).length, 4)
  assert.deepEqual(pickKeep('도커', [s('x', 'a', ''), s('y', 'b', '')], 1), ['x'])
})
