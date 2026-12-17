// 자원 경고: 잠깐 튀는 것은 넘기고, 1분 내내 높을 때만 한 번 말한다.
const MIN = 60_000

/** u = { cpu, mem, topCpu:{name,cpu}, topMem:{name,mb} } (src-tauri/src/pcinfo.rs) */
export function createResourceWatch({ now = Date.now, cpuPct = 90, memPct = 92, holdMs = MIN, cooldownMs = 30 * MIN } = {}) {
  const since = { cpu: null, mem: null }
  const told = { cpu: -Infinity, mem: -Infinity }
  function tick(u) {
    if (!u) return null
    const t = now()
    for (const [kind, high] of [['cpu', u.cpu >= cpuPct], ['mem', u.mem >= memPct]]) {
      if (!high) { since[kind] = null; continue }
      since[kind] ??= t
      if (t - since[kind] < holdMs || t - told[kind] < cooldownMs) continue
      told[kind] = t
      return { kind, text: usageText(u, kind) }
    }
    return null
  }
  return { tick }
}

export function usageText(u, kind) {
  const c = `CPU ${Math.round(u.cpu)}%${u.topCpu?.name ? ` (제일 많이: ${u.topCpu.name} ${Math.round(u.topCpu.cpu)}%)` : ''}`
  const m = `메모리 ${Math.round(u.mem)}%${u.topMem?.name ? ` (제일 많이: ${u.topMem.name} ${(u.topMem.mb / 1024).toFixed(1)}GB)` : ''}`
  if (kind === 'cpu') return `PC가 힘들어해. ${c}`
  if (kind === 'mem') return `메모리가 거의 찼어. ${m}`
  return `${c}\n${m}`
}
