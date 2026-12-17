import test from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULTS, isQuiet, loadSettings, valid } from './settings.js'
import { memoryStore } from './engine.js'

test('설정: 예전 값은 이어 쓰고, 이상한 값은 처음 값으로', () => {
  const s = loadSettings(memoryStore({ muted: true, size: 9, volume: 'x', focusMin: 25 }))
  assert.equal(s.muted, true)
  assert.equal(s.size, 1)
  assert.equal(s.volume, 100)
  assert.equal(s.focusMin, 25)
  assert.deepEqual(loadSettings(memoryStore()), DEFAULTS)
  for (const [k, v] of Object.entries(DEFAULTS)) assert.ok(valid(k, v), k)
  assert.ok(!valid('__proto__', true) && !valid('memos', []) && !valid('toString', 1))
})

test('조용한 시간: 자정을 넘겨도 된다', () => {
  const at = (h) => new Date(2026, 11, 15, h, 30).getTime()
  const q = { quiet: true, quietFrom: 23, quietTo: 8 }
  assert.deepEqual([22, 23, 3, 7, 8].map((h) => isQuiet(q, at(h))), [false, true, true, true, false])
  assert.deepEqual([12, 13, 14].map((h) => isQuiet({ quiet: true, quietFrom: 13, quietTo: 14 }, at(h))), [false, true, false])
  assert.ok(!isQuiet({ ...q, quiet: false }, at(3)))
})
