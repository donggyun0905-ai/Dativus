// 배포 연습장: 서버 네 대에 새 판을 내보내는 40분을 1초씩 흉내 낸다 (순수 함수)
// 요청은 살아 있는 서버들에 고르게 나뉜다. 켜지는 중인 서버로 간 요청과, 나쁜 판이 받은 요청의 일부가 오류가 된다.
export const DEPLOY = { how: 'rolling', ready: true, watch: 'alarm', share: 5, bake: 10, bad: 'none', db: 'none', servers: 4, rate: 50, boot: 20 };
export const HOWS = { all: '한꺼번에 껐다 켜기', rolling: '하나씩 바꾸기 (롤링)', blue: '옆에 새로 띄우고 바꾸기 (블루·그린)', canary: '조금만 먼저 보내기 (카나리)' };
export const BADS = { none: '멀쩡한 판', crash: '켜지지 않는 판', bug: '열에 둘이 오류 나는 판', slow: '10분 뒤부터 죽어 가는 판' };
export const DBS = { none: 'DB는 그대로', add: '칸을 더하기', rename: '칸 이름을 한 번에 바꾸기', steps: '더하고, 옮기고, 나중에 빼기' };
const START = 60, LONG = 2400;

/** 새 판이 요청을 받은 지 age초일 때 오류 비율 */
const sick = (bad, age) => (bad === 'crash' ? 1 : bad === 'bug' ? 0.2 : bad === 'slow' ? (age < 600 ? 0 : Math.min(1, (age - 600) / 300)) : 0);
/**
 * → {failed, down, peak, seconds: [{t, err, fresh}], events: [{t, text}], end: 'done'|'back'|'stuck', extra}
 * failed: 오류를 겪은 요청 수, down: 절반 넘게 실패한 초, extra: 배포 동안 더 쓴 서버 (대·분)
 */
export function runDeploy(input) {
  const c = { ...DEPLOY, ...input }, n = c.servers, seconds = [], events = [], say = (t, text) => events.push({ t, text });
  // 서버: v 판(old|new), up 요청을 받을 수 있는 때, on 요청을 보내 주는 때
  let men = Array.from({ length: n }, () => ({ v: 'old', up: -1e9, on: -1e9 })), split = null, step = 0, state = 'wait', next = START, done = null, bornAt = null, noticed = null, backAt = null, renamed = null, extra = 0, failed = 0, down = 0;
  const fresh = (t) => ({ v: 'new', up: c.bad === 'crash' ? Infinity : t + c.boot, on: c.ready ? (c.bad === 'crash' ? Infinity : t + c.boot) : t }), old = (t, instant) => ({ v: 'old', up: instant ? t : t + c.boot, on: c.ready || instant ? (instant ? t : t + c.boot) : t });
  say(START, `${HOWS[c.how].replace(/ \(.*/, '')} 시작`);
  for (let t = 0; t < LONG; t++) {
    if (t === START && c.db === 'rename') { renamed = t; say(t, 'DB의 칸 이름이 바뀜. 옛 판은 옛 이름을 찾는다'); }
    if (state === 'wait' && t >= next) { state = 'go'; if (c.how === 'blue' || c.how === 'canary') { split = { men: Array.from({ length: c.how === 'blue' ? n : 1 }, () => fresh(t)), part: 0 }; } }
    if (state === 'go' && t >= next) {
      if (c.how === 'all') { men = men.map(() => fresh(t)); state = 'sent'; next = t + c.boot; }
      else if (c.how === 'rolling') { const last = men[step - 1]; if (step && c.ready && t < last.on) { if (t > next + 300) { state = 'stuck'; say(t, `${step}번째 서버가 5분째 준비되지 않아 멈춤`); } } else if (step < n) { men[step] = fresh(t); step++; next = t + (c.ready ? 1 : 5); } else { state = 'sent'; } }
      else { const ok = split.men.every(m => t >= m.on); if (ok) { if (c.how === 'blue') { men = split.men; split = null; state = 'sent'; say(t, '모든 요청을 새 쪽으로 돌림'); } else { split.part = c.share / 100; state = 'bake'; next = t + c.bake * 60; say(t, `${c.share}%만 새 판으로`); } } else if (t > next + 300) { state = 'stuck'; split = null; say(t, '새 서버가 5분째 준비되지 않아 멈춤. 요청은 옛 서버가 계속 받는다'); } }
    }
    if (state === 'bake' && t >= next) { men = men.map(() => fresh(t)).map(m => ({ ...m, up: t, on: t })); split = null; state = 'sent'; say(t, '괜찮아 보여서 모두 새 판으로'); }
    if (state === 'sent' && done === null && men.every(m => m.v === 'new' && t >= Math.min(m.up, m.on))) { done = t; say(t, '모두 새 판'); }
    // 되돌리기
    if (backAt !== null && t >= backAt) {
      if (c.how === 'rolling' || c.how === 'all') { const k = c.how === 'all' ? men.findIndex(m => m.v === 'new') : men.findIndex(m => m.v === 'new'); if (k < 0) { if (state !== 'back') { state = 'back'; say(t, '모두 옛 판으로 돌아옴'); } } else if (c.how === 'all') { men = men.map(() => old(t)); } else if (t >= next) { men[k] = old(t); next = t + c.boot + 1; } }
      else if (state !== 'back') { men = Array.from({ length: n }, () => old(t, true)); split = null; state = 'back'; say(t, '요청을 옛 쪽으로 돌려놓음'); }
    }
    // 오류
    const hurt = (m) => { if (t < m.on) return null; if (t < m.up) return 1; let e = m.v === 'new' ? sick(c.bad, t - m.up) : 0; if (renamed !== null && m.v === 'old') e = Math.max(e, 0.6); return e; }, mean = (l) => { const x = l.map(hurt).filter(v => v !== null); return x.length ? x.reduce((a, b) => a + b, 0) / x.length : 1; };
    const err = split?.part ? (1 - split.part) * mean(men) + split.part * mean(split.men) : mean(men), newish = split?.part || men.filter(m => m.v === 'new' && t >= m.on).length / n;
    failed += err * c.rate; if (err > 0.5) down++; extra += split ? split.men.length : 0; seconds.push({ t, err, fresh: newish });
    if (bornAt === null && err > (split?.part ? split.part * 0.1 : 0.05)) bornAt = t; if (err <= 0.001 && noticed === null) bornAt = null;
    if (bornAt !== null && noticed === null && t - bornAt >= (c.watch === 'alarm' ? 120 : 900)) { noticed = t; backAt = t; next = t; say(t, c.watch === 'alarm' ? '2분 동안 오류가 이어져 저절로 되돌리기 시작' : '15분 뒤에야 문의를 받고 되돌리기 시작'); if (state !== 'sent') state = 'undo'; }
  }
  const peak = Math.max(...seconds.map(s => s.err)), tail = seconds.at(-1).err;
  return { cfg: c, failed: Math.round(failed), sent: c.rate * LONG, down, peak, seconds, events: events.sort((a, b) => a.t - b.t), end: state === 'back' ? 'back' : state === 'stuck' ? 'stuck' : done !== null ? 'done' : 'mixed', still: tail > 0.01, extra: Math.round(extra / 60), renamed: c.db === 'rename' };
}
