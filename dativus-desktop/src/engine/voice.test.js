import { test } from 'node:test'
import assert from 'node:assert/strict'
import { speakableText, parseWavHeader, pcm16ToFloat, createWavStream, b64ToBytes } from './voice.js'

// 목소리 서버처럼 길이 칸이 0xFFFFFFFF인 WAV 머리말
function header({ rate = 32000, ch = 1, bits = 16 } = {}) {
  const b = new Uint8Array(44)
  const dv = new DataView(b.buffer)
  const w = (o, s) => [...s].forEach((c, i) => { b[o + i] = c.charCodeAt(0) })
  w(0, 'RIFF'); dv.setUint32(4, 0xffffffff, true); w(8, 'WAVE')
  w(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, ch, true)
  dv.setUint32(24, rate, true); dv.setUint32(28, rate * ch * bits / 8, true); dv.setUint16(32, ch * bits / 8, true); dv.setUint16(34, bits, true)
  w(36, 'data'); dv.setUint32(40, 0xffffffff, true)
  return b
}
function pcm(values) {
  const b = new Uint8Array(values.length * 2)
  const dv = new DataView(b.buffer)
  values.forEach((v, i) => dv.setInt16(i * 2, v, true))
  return b
}

test('긴 답은 앞 문장 두 개만, 기호와 코드는 뺀다', () => {
  assert.equal(speakableText('다 됐어! 테스트도 통과했어. 그리고 남은 건 문서야.'), '다 됐어! 테스트도 통과했어.')
  assert.equal(speakableText('**중요**: `npm test` 를 돌려 봐.'), '중요 : 를 돌려 봐.')
  assert.equal(speakableText('여기 봐 https://example.com 좋지?'), '여기 봐 좋지?')
  assert.equal(speakableText('```js\nconst a=1\n```\n코드 고쳤어.'), '코드 고쳤어.')
  assert.equal(speakableText(''), '')
  assert.ok(speakableText('가'.repeat(500)).length <= 120)
})

test('WAV 머리말: 형식과 data 시작 위치', () => {
  const h = parseWavHeader(header())
  assert.deepEqual(h, { channels: 1, sampleRate: 32000, bits: 16, dataStart: 44 })
  assert.equal(parseWavHeader(header().slice(0, 20)), null)   // 아직 덜 옴
  assert.ok(parseWavHeader(new Uint8Array(44).fill(65)).error)
})

test('16bit PCM → 실수', () => {
  const f = pcm16ToFloat(pcm([0, 16384, -32768, 32767]))
  assert.deepEqual([...f].map((x) => Math.round(x * 1000) / 1000), [0, 0.5, -1, 1])
})

test('조각이 머리말·샘플 중간에서 잘려 와도 이어 붙인다', () => {
  const all = new Uint8Array([...header(), ...pcm([1000, 2000, 3000, 4000, 5000])])
  const s = createWavStream()
  const got = []
  for (const [a, b] of [[0, 10], [10, 45], [45, 48], [48, 51], [51, all.length]]) {
    const out = s.push(all.slice(a, b))
    if (out) got.push(...out)
  }
  assert.equal(s.format.sampleRate, 32000)
  assert.deepEqual(got.map((x) => Math.round(x * 32768)), [1000, 2000, 3000, 4000, 5000])
})

test('base64 → 바이트', () => {
  assert.deepEqual([...b64ToBytes(Buffer.from([1, 2, 255]).toString('base64'))], [1, 2, 255])
})
