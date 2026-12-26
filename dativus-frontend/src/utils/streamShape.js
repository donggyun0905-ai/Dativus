// 메시지 모양을 바꿔도 되나: 옛 메시지와 새 메시지를 하나씩 견줘 무엇이 깨지는지, 누구부터 배포할지 말한다 (순수 함수)
export const SAMPLES = { old: '{\n  "order_id": 7,\n  "amount": 12000,\n  "status": "paid",\n  "user": { "id": 3, "city": "서울" }\n}', now: '{\n  "order_id": "7",\n  "price": 12000,\n  "status": "paid",\n  "coupon": null,\n  "user": { "id": 3 }\n}' };
const kind = (v) => (v === null ? '빈 값' : Array.isArray(v) ? '목록' : typeof v === 'object' ? '묶음' : typeof v === 'string' ? '글자' : typeof v === 'boolean' ? '참거짓' : Number.isInteger(v) ? '정수' : '소수');
const flat = (o, at = '', out = new Map()) => { for (const [k, v] of Object.entries(o)) { out.set(at + k, v); if (kind(v) === '묶음') flat(v, `${at}${k}.`, out); else if (kind(v) === '목록' && kind(v[0]) === '묶음') flat(v[0], `${at}${k}[].`, out); } return out; };
const isTime = (v) => typeof v === 'string' && /^\d{4}-\d\d-\d\d(?:[T ]|$)/.test(v);
export function readShape(text, name) { let v; try { v = JSON.parse(text); } catch (e) { throw new Error(`${name}: JSON이 아니에요. ${e.message}`, { cause: e }); } if (kind(v) !== '묶음') throw new Error(`${name}: { } 로 감싼 메시지 하나를 넣어 주세요.`); return flat(v); }

/** → {items: [{level, what, why, how}], first: '받는 쪽'|'보내는 쪽'|'', safe} */
export function compareShapes(oldText, newText) {
  const a = readShape(oldText, '지금 메시지'), b = readShape(newText, '바꿀 메시지'), items = [], say = (level, what, why, how) => items.push({ level, what, why, how }), under = (k, set) => [...set].some(p => k.startsWith(`${p}.`) || k.startsWith(`${p}[].`));
  const gone = new Set([...a.keys()].filter(k => !b.has(k))), added = new Set([...b.keys()].filter(k => !a.has(k))), top = (s) => [...s].filter(k => !under(k, s)), used = new Set();
  for (const k of top(gone)) {
    const near = top(added).filter(n => !used.has(n) && kind(b.get(n)) === kind(a.get(k)) && n.split('.').slice(0, -1).join() === k.split('.').slice(0, -1).join()), same = near.find(n => JSON.stringify(b.get(n)) === JSON.stringify(a.get(k)));
    if (same) { used.add(same); say('위험', `${k} → ${same}: 이름을 바꿨어요`, '받는 쪽은 옛 이름을 찾다가 오류가 나거나, 빈 값으로 넣어요. 토픽에 남아 있는 옛 메시지는 옛 이름 그대로예요.', `한동안 둘 다 보내세요. 받는 쪽이 모두 ${same}을(를) 읽게 된 뒤에 ${k}을(를) 빼요.`); }
    else say('위험', `${k}: 칸을 없앴어요`, '이 칸을 읽는 곳이 하나라도 있으면 거기서 멈춰요. 누가 읽는지 보내는 쪽은 모를 때가 많아요.', '읽는 곳이 없는 것을 확인한 뒤, 받는 쪽을 먼저 고치고 나서 빼세요.');
  }
  for (const k of top(added)) if (!used.has(k)) say('괜찮음', `${k}: 새 칸이 생겼어요`, '받는 쪽이 모르는 칸을 그냥 지나치면 아무 일도 없어요.', '받는 쪽이 “모르는 칸이 있으면 오류”로 되어 있지 않은지만 보세요. 옛 메시지에는 이 칸이 없으니, 읽을 때는 없을 수도 있다고 보세요.');
  for (const [k, v] of a) {
    if (!b.has(k)) continue; const x = kind(v), y = kind(b.get(k)); if (x === y) { if (x === '글자' && isTime(v) !== isTime(b.get(k))) say('위험', `${k}: 날짜의 모양이 바뀌었어요`, '글자인 것은 같아서 보내고 받는 데는 티가 안 나요. 날짜로 바꾸는 곳에서 멈추거나 엉뚱한 날이 돼요.', '새 이름의 칸으로 보내세요.'); else if (x === '글자' && isTime(v) && /(?:Z|[+-]\d\d:?\d\d)$/.test(v) !== /(?:Z|[+-]\d\d:?\d\d)$/.test(b.get(k))) say('위험', `${k}: 시간대 표시가 ${/Z$|[+-]\d\d:?\d\d$/.test(v) ? '사라졌어요' : '생겼어요'}`, '아홉 시간이 어긋날 수 있어요. 오류는 나지 않아요.', '늘 시간대를 붙여 보내세요 (예: 2026-12-25T09:00:00+09:00).'); continue; }
    if (y === '빈 값') say('주의', `${k}: 비어 올 수 있게 됐어요`, `받는 표의 칸이 NOT NULL이면 거기서 멈춰요. 합계나 평균에서는 말없이 빠져요.`, '받는 쪽이 비어 있을 때 어떻게 할지 먼저 정하고 배포하세요.');
    else if (x === '빈 값') say('주의', `${k}: 전에는 비어 있어서 종류를 알 수 없어요`, `이제 ${y}(으)로 와요. 받는 쪽이 어떤 종류로 여기고 있었는지 확인해야 해요.`, '값이 들어 있는 옛 메시지로 다시 견줘 보세요.');
    else if (x === '정수' && y === '소수') say('주의', `${k}: 정수에서 소수로 바뀌었어요`, '받는 표의 칸이 정수면 말없이 반올림되거나 멈춰요. 합계가 조금씩 어긋나요.', '받는 표의 칸을 NUMERIC으로 먼저 바꾸세요.');
    else if (x === '소수' && y === '정수') say('괜찮음', `${k}: 소수였는데 정수로 왔어요`, '소수 자리로 받던 곳은 그대로 받을 수 있어요. 우연히 딱 떨어진 값일 수도 있어요.', '');
    else say('위험', `${k}: ${x}에서 ${y}(으)로 바뀌었어요`, x === '정수' && y === '글자' ? '어떤 곳은 알아서 숫자로 바꿔 받고 어떤 곳은 멈춰요. 글자로 견주면 "9"가 "10"보다 커요.' : '읽는 코드가 거의 틀림없이 멈춰요.', '있던 칸의 종류는 바꾸지 말고, 새 이름의 칸을 더해 둘 다 보내세요.');
  }
  const rank = { 위험: 0, 주의: 1, 괜찮음: 2 }, bad = items.some(i => i.level !== '괜찮음'); items.sort((x, y) => rank[x.level] - rank[y.level]);
  return { items, first: bad ? '받는 쪽' : items.length ? '보내는 쪽' : '', safe: !bad };
}
