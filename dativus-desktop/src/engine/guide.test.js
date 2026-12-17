import test from 'node:test'
import assert from 'node:assert/strict'
import { GUIDE } from './guide.js'
import { localCommand, isPastLookup } from './commands.js'
import { parseTimeQuery } from './timeline.js'
import { FIND_RE, OPEN_RE } from './find.js'

const items = GUIDE.flatMap((g) => g.items)

test('설명서의 예시 말은 정말 그 기능으로 간다', () => {
  const want = {
    briefing: ['briefing'], research: ['research', 'research_list'], resume: ['resume'], focus: ['focus_start', 'focus_stop'], memo: ['memo_add', 'memo_list'], remind: ['remind'], error: ['error_help'],
    clip: ['clip'], summary: ['summarize'], weekly: ['weekly'], resource: ['resource'], downloads: ['downloads'], mood: ['growth'],
  }
  for (const it of items) {
    for (const s of it.say) {
      const type = localCommand(s)?.type
      if (want[it.id]) assert.ok(want[it.id].includes(type), `${it.title}: "${s}" → ${type}`)
      else assert.equal(type, undefined, `${it.title}: "${s}"은 다른 기능이 가로챈다 (${type})`)
      if (it.id === 'past') assert.ok(isPastLookup(s) && parseTimeQuery(s), s)
      if (it.id === 'find') assert.ok(FIND_RE.test(s) && !OPEN_RE.test(s), s)
      if (it.id === 'open') assert.ok(OPEN_RE.test(s), s)
    }
  }
})

test('설명서: 이름이 겹치지 않고 설명이 비어 있지 않다', () => {
  assert.equal(new Set(items.map((i) => i.id)).size, items.length)
  for (const it of items) assert.ok(it.title && it.what.length > 10, it.id)
})
