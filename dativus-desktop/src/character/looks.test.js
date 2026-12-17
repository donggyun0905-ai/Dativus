import test from 'node:test'
import assert from 'node:assert/strict'
import { LOOKS, crowPose } from './looks.js'
import { loadSettings } from '../engine/settings.js'

test('까마귀 움직임은 튀지 않고 정해진 범위 안에 있다', () => {
  for (const o of [{}, { talking: true }, { pose: 'petted' }, { pose: 'held' }]) {
    let last = null
    for (let t = 0; t < 40; t += 1 / 30) {
      const m = crowPose(t, o)
      assert.ok(Math.abs(m.wing) <= 24 && Math.abs(m.headTurn) < 5 && m.jaw >= 0.3 && m.jaw <= 1 && Math.abs(m.breath) < 0.02, JSON.stringify(m))
      if (last && o.pose !== 'held') assert.ok(Math.abs(m.wing - last.wing) < 6, `${t}`)
      last = m
    }
  }
  assert.equal(crowPose(1, { pose: 'petted' }).eyes, 'happy')
  assert.equal(crowPose(1).jaw, 1)
})

test('캐릭터 자리는 창(260x420) 안', () => {
  for (const l of Object.values(LOOKS)) {
    assert.ok(l.box.left + l.box.w <= 260 && l.box.h <= 420 && l.head.y >= 420 - l.box.h)
    assert.ok(l.pen.x + 98 <= 260)   // 깃펜 그림은 깃펜 창의 왼쪽 58~98
  }
})

test('처음 캐릭터는 까마귀이고, 고른 값은 그대로 남는다', () => {
  assert.equal(loadSettings({ get: () => undefined }).look, 'crow')
  assert.equal(loadSettings({ get: (k) => (k === 'look' ? 'dati' : undefined) }).look, 'dati')
})
