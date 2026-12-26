// 실시간 연습장의 엔진: 주문이 Kafka를 지나 표에 쌓이는 길을 0.02초씩 흉내 낸다 (순수 함수, 같은 설정이면 늘 같은 결과).
// 진짜 Kafka와 같은 것: 키 → 파티션 계산(murmur2), 파티션 안에서만 순서 보장, 파티션 하나는 한 컨슈머만, 커밋한 곳부터 다시 읽기.
// 단순하게 한 것: 네트워크 지연은 0, 다시 나눈 뒤에도 같은 컨슈머가 같은 파티션을 맡는다.
export const START = { rate: 20, key: 'order', partitions: 3, consumers: 3, work: 60, batch: 50, commit: 'after', sink: 'append', guard: false, bad: 'stop', idempotent: true, acks: 'all', time: 'event', wait: 10, session: 10, named: false, skew: false, late: false, from: 'direct', brokers: 1, incident: '' };
export const INCIDENTS = { kill: '컨슈머 하나가 갑자기 죽는다', poison: '읽을 수 없는 메시지가 섞인다', burst: '주문이 갑자기 다섯 배로 몰린다', blip: '보내는 쪽 네트워크가 끊겼다 이어진다', leader: '복사가 밀린 순간 브로커가 죽는다', app: '주문을 저장한 앱이 보내기 직전에 죽는다', grow: '도는 중에 파티션을 두 배로 늘린다' };
export const STEPS = ['주문', '결제', '배송'], SECONDS = 120, WINDOW = 10;
const LIMIT = 300, TICK = 20, AT = 40, POLL = 1;

/** Kafka의 기본 파티션 계산과 같은 murmur2 */
export function murmur2(text) {
  const b = new TextEncoder().encode(text), m = 0x5bd1e995; let h = 0x9747b28c ^ b.length, i = 0;
  for (; i + 4 <= b.length; i += 4) { let k = b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24); k = Math.imul(k, m); k ^= k >>> 24; h = Math.imul(h, m) ^ Math.imul(k, m); }
  const left = b.length - i; if (left > 2) h ^= b[i + 2] << 16; if (left > 1) h ^= b[i + 1] << 8; if (left > 0) h = Math.imul(h ^ b[i], m);
  h ^= h >>> 13; h = Math.imul(h, m); return h ^ (h >>> 15);
}
export const partitionOf = (key, n) => (murmur2(key) & 0x7fffffff) % n;
/** 파티션 나누기 (range): 앞 컨슈머부터 하나씩 더 */
export const shareOut = (partitions, consumers) => { const each = Math.floor(partitions / consumers), more = partitions % consumers; let p = 0; return Array.from({ length: consumers }, (_, i) => Array.from({ length: each + (i < more ? 1 : 0) }, () => p++)); };

/** 보낼 주문들: 주문마다 주문 → 결제 → 배송. at은 보내는 때, made는 일어난 때 (초) */
export function eventsOf(cfg) {
  let seed = 20261226; const R = () => (seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff, out = []; let order = 0, debt = 0;
  for (let t = 0; t < SECONDS; t += 0.1) {
    debt += (cfg.rate / 3) * 0.1 * (cfg.incident === 'burst' && t >= AT && t < AT + 20 ? 5 : 1);
    while (debt >= 1) { debt--; order++; const shop = cfg.skew && R() < 0.7 ? 1 : 1 + Math.floor(R() * 40), amount = 1000 * (5 + Math.floor(R() * 46)), late = cfg.late && R() < 0.08 ? 15 + R() * 45 : 0; let when = t + R() * 0.1; for (let s = 0; s < 3; s++) { out.push({ order, shop, amount, step: s, made: when, at: when + late }); when += 0.3 + R() * 1.5; } }
  }
  out.sort((a, b) => a.at - b.at || a.order - b.order || a.step - b.step); out.forEach((e, i) => { e.id = i + 1; });
  if (cfg.incident === 'poison') { const e = out.find(x => x.at >= AT && x.step === 1); e.bad = true; }
  return out;
}

export function simulate(input) {
  const cfg = { ...START, ...input }, events = eventsOf(cfg), most = cfg.partitions * (cfg.incident === 'grow' ? 2 : 1), logs = Array.from({ length: most }, () => []), committed = logs.map(() => 0), seconds = [];
  let seed = 7; const R = () => (seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff;
  // 결과: 장부(결제마다 한 줄)와 주문 상태
  const ledger = [], seen = new Set(), state = new Map(), dead = [], skipped = [], twice = new Set(), handled = new Map(), windows = new Map(), dropped = [];
  let open = cfg.partitions, share = shareOut(open, cfg.consumers), regroup = false, lostInApp = 0;
  const ofPart = (p) => men.find(m => m.parts.includes(p));
  let next = 0, sticky = 0, stickyTill = 0, lostInBroker = 0, sentTwice = 0, slowest = 0, crashes = 0; const marks = new Map();
  const men = share.map((parts, i) => ({ i, parts, pos: new Map(parts.map(p => [p, 0])), hand: [], done: 0, free: 0, down: 0, auto: 5, turn: 0 }));
  const put = (p, e) => logs[p].push(e);
  // 갑자기 죽으면 소식이 끊긴 것을 알 때까지(session), 오류로 끝나면 나간다고 알리므로 3초 만에 이어진다
  // 이름표가 없으면 새 컨슈머가 들어올 때 모두 줄을 내려놓고, 죽은 것이 확인될 때까지 아무도 시작하지 못한다
  let still = [0, 0];
  const crash = (m, t, gone = cfg.session) => { const down = cfg.named ? 2 : gone; if (!cfg.named) still = [t >= still[1] ? t + 1 : still[0], Math.max(still[1], t + down)]; m.down = t + down; m.hand = []; m.done = 0; crashes++; };
  const finish = (e, t, p) => {
    slowest = Math.max(slowest, t - e.at); if (handled.has(e.id)) twice.add(e.id); handled.set(e.id, (handled.get(e.id) || 0) + 1);
    const again = seen.has(e.id); seen.add(e.id); if (again && cfg.sink !== 'append') return;
    const was = state.get(e.order); if (!cfg.guard || was === undefined || was < e.step) state.set(e.order, e.step);
    if (e.step !== 1) return; ledger.push(e);
    const w = Math.floor((cfg.time === 'event' ? e.made : t) / WINDOW), end = (w + 1) * WINDOW; marks.set(p, Math.max(marks.get(p) ?? -Infinity, e.made)); const mark = Math.min(...marks.values());      // 창 집계: 파티션마다 가장 새 시각을 재고, 가장 뒤처진 것보다 wait초 지나면 닫는다
    if (cfg.time === 'event' && end + cfg.wait <= mark) dropped.push(e); else windows.set(w, (windows.get(w) || 0) + e.amount);
  };
  let t = 0;
  for (let n = 0; t < LIMIT; n++) {
    t = (n * TICK) / 1000;
    const cut = cfg.incident === 'blip' && t >= AT && t < AT + 3;      // 끊긴 동안 모아 두었다가 한꺼번에
    if (cfg.incident === 'grow' && open < most && t >= AT) { open = most; regroup = true; }
    if (regroup && men.every(m => !m.down && m.done >= m.hand.length && !m.hand.length)) {      // 모두 손을 비운 뒤 줄을 다시 나눈다. 커밋한 곳부터
      if (cfg.commit === 'auto') men.forEach(m => m.parts.forEach(p => { committed[p] = m.pos.get(p); }));
      share = shareOut(open, cfg.consumers); men.forEach((m, i) => { m.parts = share[i]; m.pos = new Map(share[i].map(p => [p, committed[p]])); m.since = null; m.free = t + 1; }); regroup = false;
    }
    const box = cfg.from === 'outbox' ? 0.5 : 0, away = cfg.incident === 'app' && box && t >= AT && t < AT + 3;      // 아웃박스: 0.5초마다 옮긴다. 옮기는 쪽이 죽었다 켜지면 마지막 묶음을 다시 보낸다
    if (!cut && !away) while (next < events.length && events[next].at + box <= t) {
      const e = events[next++]; if (t >= stickyTill) { sticky = Math.floor(R() * open); stickyTill = t + 0.1; }
      const p = cfg.key === 'none' ? sticky : partitionOf(cfg.key === 'order' ? `order-${e.order}` : `shop-${e.shop}`, open);
      if (cfg.incident === 'app' && !box && e.at >= AT && e.at < AT + 0.5) { lostInApp++; continue; }      // DB에는 있는데 Kafka에는 없다
      if (cfg.incident === 'leader' && cfg.acks === '1' && e.at >= AT && e.at < AT + 0.5) { lostInBroker++; continue; }      // 받았다고 했지만 복사하기 전에 죽었다
      put(p, e); if (cfg.incident === 'app' && box && e.at + box >= AT - 0.5 && e.at + box < AT) { put(p, e); sentTwice++; }
      if (cfg.incident === 'blip' && !cfg.idempotent && e.at >= AT && e.at < AT + 3) { put(p, e); sentTwice++; }      // 받았다는 답이 안 와서 한 번 더 보냈다
    }
    for (const m of men) {
      if (m.down) { if (t < m.down) continue; m.down = 0; m.free = t; m.parts.forEach(p => m.pos.set(p, committed[p])); }      // 새 컨슈머가 커밋한 곳부터
      if (cfg.incident === 'kill' && m.i === 0 && !m.killed && t >= AT && ((m.done >= 2 && m.hand.length > m.done + 1) || t > AT + 30)) { m.killed = true; m.since = null; crash(m, t); continue; }
      if (cfg.kills?.some(([at, who], k) => who === m.i && t >= at && !m[`k${k}`] && (m[`k${k}`] = true))) { m.since = null; crash(m, t); continue; }      // 시험용: 정한 때에 죽인다
      if (cfg.commit === 'auto' && t >= m.auto) { m.parts.forEach(p => { committed[p] = Math.max(committed[p], m.pos.get(p)); }); m.auto = t + 5; }      // 건네준 곳까지 5초마다
      while (m.free <= t && !m.down) {
        if (m.done < m.hand.length) {
          const { e } = m.hand[m.done]; if (m.busy !== e) { m.busy = e; m.free = Math.max(m.free, t - TICK / 1000) + cfg.work / 1000; if (m.free > t) break; }
          m.busy = null;
          if (e.bad) { if (cfg.bad === 'stop') { crash(m, t, 3); break; } (cfg.bad === 'dlq' ? dead : skipped).push(e); } else finish(e, t, m.hand[m.done].p);
          if (cfg.sink === 'tx') committed[m.hand[m.done].p] = m.hand[m.done].o + 1;      // 결과와 읽은 곳을 한 거래로
          m.done++; continue;
        }
        if (m.hand.length && cfg.commit === 'after' && cfg.sink !== 'tx') for (const { p, o } of m.hand) committed[p] = Math.max(committed[p], o + 1);
        m.hand = []; m.done = 0;
        if (regroup) { m.free = t + TICK / 1000; m.since = null; break; }
        if (t >= still[0] && t < still[1]) { m.free = t + TICK / 1000; m.since = null; break; }
        const ready = m.parts.reduce((x, p) => x + logs[p].length - m.pos.get(p), 0); m.since ??= t; if (ready < cfg.batch && t < m.since + POLL) { m.free = t + TICK / 1000; break; }      // batch개가 차거나 1초가 지나야 건네준다
        m.since = null;
        for (let k = 0; k < m.parts.length && m.hand.length < cfg.batch; k++) { const p = m.parts[(m.turn + k) % m.parts.length], from = m.pos.get(p), some = logs[p].slice(from, from + cfg.batch - m.hand.length); some.forEach((e, j) => m.hand.push({ e, p, o: from + j })); m.pos.set(p, from + some.length); }
        m.turn++; if (!m.hand.length) { m.free = t + TICK / 1000; break; }
        if (cfg.commit === 'before' && cfg.sink !== 'tx') m.parts.forEach(p => { committed[p] = m.pos.get(p); });
        m.busy = null; m.free = Math.max(m.free, t - TICK / 1000);
      }
    }
    if (n % (1000 / TICK) === 0) seconds.push({ t: Math.round(t), share, lag: logs.slice(0, open).map((l, p) => { const m = ofPart(p); if (!m) return l.length; const inHand = m.hand.slice(m.done).filter(h => h.p === p).length; return l.length - (m.down ? committed[p] : m.pos.get(p) - inHand); }), down: men.filter(m => m.down).map(m => m.i), wait: regroup || (t >= still[0] && t < still[1]), done: handled.size });
    if (t > SECONDS + 5 && next >= events.length && !regroup && men.every(m => !m.down && m.done >= m.hand.length) && logs.every((l, p) => p >= open || ofPart(p).pos.get(p) >= l.length)) break;
  }
  const good = events.filter(e => !e.bad), paid = good.filter(e => e.step === 1), truth = paid.reduce((s, e) => s + e.amount, 0), sum = ledger.reduce((s, e) => s + e.amount, 0), last = new Map(); good.forEach(e => last.set(e.order, Math.max(last.get(e.order) ?? -1, e.step)));
  const waiting = logs.reduce((s, l, p) => s + (p < open ? l.length - (ofPart(p)?.pos.get(p) ?? 0) : 0), 0) + men.reduce((s, m) => s + m.hand.length - m.done, 0) + men.filter(m => m.down).reduce((s, m) => s + m.parts.reduce((x, p) => x + m.pos.get(p) - committed[p], 0), 0), missing = good.filter(e => !handled.has(e.id)).length;
  const wrong = [...last].filter(([o, s]) => state.has(o) && state.get(o) !== s).length, right = new Map(); paid.forEach(e => { const w = Math.floor(e.made / WINDOW); right.set(w, (right.get(w) || 0) + e.amount); });
  const peak = Math.max(...seconds.map(s => s.lag.reduce((a, b) => a + b, 0)));
  return { cfg, truth, sum, sent: events.length, stuck: waiting > 0 && missing > 0, waiting, lost: waiting > 0 ? 0 : missing, lostInBroker, lostInApp, sentTwice, again: twice.size, counted: ledger.length - new Set(ledger.map(e => e.id)).size, wrong, dead: dead.length, skipped: skipped.length, crashes, peak, slowest: Math.round(slowest * 10) / 10, idle: men.filter(m => !m.parts.length).map(m => m.i), sizes: logs.map(l => l.length), share, seconds, tail: Math.round(t), dropped: dropped.length, windows: [...new Set([...right.keys(), ...windows.keys()])].sort((a, b) => a - b).map(w => ({ from: w * WINDOW, right: right.get(w) || 0, got: windows.get(w) || 0 })) };
}
