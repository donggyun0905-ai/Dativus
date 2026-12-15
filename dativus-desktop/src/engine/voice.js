// Dati 목소리 (개인용): 서버에서 흘러오는 WAV를 받는 대로 바로 재생한다.
// 목소리 서버는 길이 칸이 0xFFFFFFFF인 WAV 머리말을 먼저 보내고, 그 뒤로 16bit PCM 조각을 보낸다.
// 그래서 <audio>로 통째로 받지 않고, 머리말을 읽은 뒤 조각마다 Web Audio로 이어 붙인다.

// 긴 답은 앞의 문장 몇 개만 읽는다 (CPU 서버라 길수록 오래 걸린다)
export function speakableText(answer, { sentences = 2, maxChars = 120 } = {}) {
  let t = String(answer || '')
    .replace(/```[\s\S]*?```/g, ' ')          // 코드 블록
    .replace(/`[^`]*`/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')           // 주소
    .replace(/[#*_>|~]+/g, ' ')                // 마크다운 기호
    .replace(/\s+/g, ' ')
    .trim()
  if (!t) return ''
  const parts = t.match(/[^.!?。…]+[.!?。…]*/g) || [t]
  let out = ''
  for (const p of parts.slice(0, sentences)) {
    if (out && (out + p).length > maxChars) break
    out += p
  }
  out = out.trim()
  return out.length > maxChars ? out.slice(0, maxChars).trim() : out
}

// WAV 머리말 읽기: 'fmt ' 칸에서 형식, 'data' 칸 시작 위치를 찾는다. 아직 덜 왔으면 null
export function parseWavHeader(bytes) {
  const tag = (o) => String.fromCharCode(bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3])
  if (bytes.length < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return bytes.length < 12 ? null : { error: 'WAV가 아니에요' }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let o = 12
  let fmt = null
  while (o + 8 <= bytes.length) {
    const id = tag(o)
    const size = dv.getUint32(o + 4, true)
    if (id === 'fmt ') {
      if (o + 8 + 16 > bytes.length) return null
      fmt = { channels: dv.getUint16(o + 10, true), sampleRate: dv.getUint32(o + 12, true), bits: dv.getUint16(o + 22, true) }
    } else if (id === 'data') {
      if (!fmt) return { error: 'fmt 칸이 없어요' }
      return { ...fmt, dataStart: o + 8 }
    }
    o += 8 + size + (size % 2)
  }
  return null
}

// 16bit PCM(리틀 엔디언) → -1~1 실수. 채널이 둘 이상이면 첫 채널만
export function pcm16ToFloat(bytes, channels = 1) {
  const frame = 2 * channels
  const n = Math.floor(bytes.length / frame)
  const dv = new DataView(bytes.buffer, bytes.byteOffset, n * frame)
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) out[i] = dv.getInt16(i * frame, true) / 32768
  return out
}

function concat(a, b) {
  const c = new Uint8Array(a.length + b.length)
  c.set(a, 0); c.set(b, a.length)
  return c
}

// 조각을 받아 머리말·남는 바이트를 처리하고, 재생할 샘플을 돌려준다 (Web Audio와 분리해서 시험 가능)
export function createWavStream() {
  let buf = new Uint8Array(0)
  let fmt = null
  return {
    get format() { return fmt },
    push(chunk) {
      buf = concat(buf, chunk)
      if (!fmt) {
        const h = parseWavHeader(buf)
        if (!h) return null
        if (h.error) throw new Error(h.error)
        if (h.bits !== 16) throw new Error(`16bit WAV만 돼요 (${h.bits}bit)`)
        fmt = h
        buf = buf.slice(h.dataStart)
      }
      const frame = 2 * fmt.channels
      const usable = buf.length - (buf.length % frame)
      if (!usable) return null
      const samples = pcm16ToFloat(buf.subarray(0, usable), fmt.channels)
      buf = buf.slice(usable)
      return samples
    },
  }
}

// base64 → 바이트
export function b64ToBytes(s) {
  const bin = atob(s)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

// Web Audio 재생기. start(id) → chunk(id, bytes)... → end(id). 첫 소리가 나면 onFirstSound, 다 끝나면 onDone
export function createVoicePlayer({ onFirstSound, onDone } = {}) {
  let ctx = null
  let gain = null
  let volume = 1
  let cur = null   // { id, stream, next, sources, ended, started }
  const finish = (c) => {
    if (cur !== c) return
    cur = null
    onDone?.(c.id)
  }
  const maybeDone = (c) => {
    if (c.ended && c.sources.size === 0) finish(c)
  }
  return {
    start(id) {
      this.stop()
      ctx = ctx || new (window.AudioContext || window.webkitAudioContext)()
      if (!gain) { gain = ctx.createGain(); gain.connect(ctx.destination) }
      gain.gain.value = volume
      ctx.resume?.()
      cur = { id, stream: createWavStream(), next: 0, sources: new Set(), ended: false, started: false }
    },
    chunk(id, bytes) {
      const c = cur
      if (!c || c.id !== id) return
      const samples = c.stream.push(bytes)
      if (!samples || !samples.length) return
      const { sampleRate } = c.stream.format
      const ab = ctx.createBuffer(1, samples.length, sampleRate)
      ab.copyToChannel(samples, 0)
      const src = ctx.createBufferSource()
      src.buffer = ab
      src.connect(gain)
      const at = Math.max(ctx.currentTime + 0.05, c.next)
      src.start(at)
      c.next = at + ab.duration
      c.sources.add(src)
      src.onended = () => { c.sources.delete(src); maybeDone(c) }
      if (!c.started) { c.started = true; onFirstSound?.(id) }
    },
    end(id) {
      const c = cur
      if (!c || c.id !== id) return
      c.ended = true
      maybeDone(c)
    },
    stop() {
      const c = cur
      if (!c) return
      cur = null
      for (const s of c.sources) { try { s.stop() } catch { /* 이미 끝남 */ } }
      onDone?.(c.id)
    },
    /** 0~1 */
    setVolume(v) { volume = v; if (gain) gain.gain.value = v },
    get playingId() { return cur?.id ?? null },
  }
}
