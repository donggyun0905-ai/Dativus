// 파이프라인 점검 (순수 함수): 오류는 안 나는데 숫자가 조용히 틀리는 것들을 짚는다.
// run은 예시로 돌려 본 결과(pipeRun.rehearse). 있으면 “3줄이 5줄이 됐어요”처럼 실제 숫자로 말한다.
// 하나: {key, node, level: 위험|주의|제안, what, when, why, doing?, fix?: doc → doc}
import { around, readsDay, setConf, wedge, wipesPast } from './pipe.js';
import { sameRows } from './pipeRun.js';

const isWhen = (c) => c.kind === 'date' || c.kind === 'time', LEVEL = { 위험: 0, 주의: 1, 제안: 2 };
const PRIVATE = /e?mail|phone|mobile|address|birth|password|ssn|resident|이메일|전화|휴대폰|주소|생일|생년월일|비밀번호|주민/i;

export function review(doc, { at }, run) {
  const out = [], ready = (n) => at[n.id]?.ready, cols = (id) => at[id]?.cols || [], step = (id) => run?.at[id];
  const add = (node, rule, level, what, when, why, doing, fix) => out.push({ key: `${node.id}:${rule}`, node: node.id, level, what, when, why, ...(fix ? { doing, fix } : {}) });
  const saves = doc.nodes.filter(n => n.kind === 'save');

  for (const n of doc.nodes) {
    if (!ready(n)) continue;
    const c = n.conf, before = around(doc, n.id, true), daily = before.filter(readsDay), mine = cols(n.id), dated = mine.find(isWhen);
    if (n.kind === 'save') {
      const [, once, twice] = run ? run.tables.map(t => t[c.table] || []) : [];
      if (c.mode === 'append') add(n, 'append', '위험', '두 번 돌리면 같은 줄이 또 쌓여요', run && !sameRows(once, twice) ? `예시로 두 번 돌리니 ${once.length}줄이 ${twice.length}줄이 됐어요.` : '실패해서 다시 돌리거나 실수로 두 번 누르면 생겨요.', 'Airflow는 실패하면 저절로 다시 돌려요. 그래서 몇 번을 돌려도 결과가 같아야 해요 (멱등성).',
        dated ? `\`${dated.name}\` 기준으로 하루치만 갈아 끼워요` : '', dated && (d => setConf(d, n.id, { mode: 'day', day: dated.name })));
      if (wipesPast(doc, n.id)) add(n, 'wipe', '위험', '지난 날의 기록이 사라져요', '앞에서 하루치만 읽는데, 저장할 때 표를 통째로 비워요. 돌리고 나면 그날 것만 남아요.', '“전부 지우고 새로 넣기”는 매번 전부 읽을 때만 맞아요.', dated ? `\`${dated.name}\` 기준으로 하루치만 갈아 끼워요` : '', dated && (d => setConf(d, n.id, { mode: 'day', day: dated.name })));
      if (c.mode === 'day' && step(n.id)?.lost.length) add(n, 'outside', '위험', '저장되지 않고 버려지는 줄이 있어요', `예시에서 ${step(n.id).seen}줄 가운데 ${step(n.id).lost.length}줄은 \`${c.day}\`가 처리하는 날이 아니라서 버려져요.`, '읽을 때 고른 날짜와 저장할 때의 날짜가 서로 다른 뜻일 때 생겨요. 주문한 날로 읽고 배송한 날로 저장하는 경우가 그래요.');
      if (c.mode === 'upsert') for (const k of c.keys) {
        const blank = step(n.id)?.rows.filter(r => r[k] === null).length || 0, loose = around(doc, n.id, true).some(x => x.kind === 'join' && x.conf.how === 'left' && cols(x.id).some(y => y.name === k) && !cols(at[x.id].from.left).some(y => y.name === k));
        if ((blank || loose) && !before.some(x => (x.kind === 'filter' && x.conf.rules.some(r => r.col === k && r.op === 'notnull')))) add(n, `blank-${k}`, '위험', `\`${k}\`가 비면 저장이 통째로 실패해요`, blank ? `예시에 \`${k}\`가 빈 줄이 ${blank}개 있어요.` : '합치기에서 짝을 못 찾은 줄은 이 칸이 비어요.', '키는 비어 있을 수 없어요. 한 줄 때문에 그날 것이 모두 저장되지 않아요.', `앞에 “\`${k}\`가 비어 있지 않은 줄만” 거르기를 넣어요`, d => wedge(d, n.id, 'in', 'filter', { rules: [{ col: k, op: 'notnull', value: '' }] }, `${k} 빈 줄 빼기`));
      }
      const secret = mine.filter(x => PRIVATE.test(x.name));
      if (secret.length) add(n, 'private', '주의', '개인정보를 그대로 옮겨요', `${secret.map(x => `\`${x.name}\``).join(', ')} 칸이 새 표에도 저장돼요. 분석용 표는 보는 사람이 더 많아요.`, '꼭 필요하지 않으면 옮기지 않는 것이 가장 안전해요. 회원 번호만으로도 대부분의 분석은 돼요.', '그 칸을 빼고 저장해요', mine.length > secret.length && !(c.keys || []).some(k => secret.some(x => x.name === k)) && !secret.some(x => x.name === c.day) && (d => wedge(d, n.id, 'in', 'select', { items: mine.filter(x => !secret.includes(x)).map(x => ({ col: x.name, as: '' })) }, '개인정보 빼기')));
      if (!before.some(x => x.kind === 'check') && !around(doc, n.id, true).some(x => x.kind === 'save')) {
        const key = mine.find(x => x.kind === 'num') || mine.find(x => x.kind === 'int');
        add(n, 'nocheck', '제안', '저장하기 전에 확인하는 곳이 없어요', '원본이 잘못돼도 그대로 저장돼서, 며칠 뒤 다른 사람이 발견해요.', '실무에서는 “비어 있지 않다, 0 이상이다, 몇 줄은 있다” 같은 검사를 꼭 둬요.', '“한 줄은 있다”와 “비어 있지 않다” 검사를 넣어요', d => wedge(d, n.id, 'in', 'check', { rules: [{ col: '', test: 'rows', value: '1' }, ...(key ? [{ col: key.name, test: 'notnull', value: '' }] : [])] }, '저장 전에 검사'));
      }
    }
    if (n.kind === 'join') {
      const right = doc.nodes.find(x => x.id === at[n.id].from.right), rows = step(right.id)?.rows || [], seen = rows.map(r => r[c.rightKey]).filter(v => v !== null), twice = seen.length - new Set(seen).size;
      const one = /^(id|번호)$/i.test(c.rightKey) || right.conf.keys?.length === 1 && (right.conf.keys[0] === c.rightKey || (right.conf.keys[0].as || right.conf.keys[0].col) === c.rightKey) && (right.kind === 'dedupe' || right.kind === 'group');
      const grew = step(n.id) ? step(n.id).rows.length - step(at[n.id].from.left).rows.length : 0, summed = around(doc, n.id).some(x => x.kind === 'group' && x.conf.aggs.some(g => g.fn === 'sum' || g.fn === 'count'));
      if (twice || !one) add(n, 'fanout', twice && summed ? '위험' : '주의', '합치면서 줄이 늘어날 수 있어요', twice ? `오른쪽 표의 \`${c.rightKey}\`에 같은 값이 여러 줄이에요.${grew > 0 ? ` 예시에서 줄이 ${grew}개 늘었어요.` : ''}` : `오른쪽 표에 같은 \`${c.rightKey}\`가 여러 줄 있으면 왼쪽 줄이 그만큼 불어나요.`, `${summed ? '뒤에서 더하거나 세기 때문에 매출이 실제보다 커져요. ' : ''}오류가 나지 않아서 가장 늦게 발견되는 실수예요.`, `오른쪽 표에서 \`${c.rightKey}\`마다 한 줄만 남겨요`, d => wedge(d, n.id, 'right', 'dedupe', { keys: [c.rightKey], latest: '' }, `${c.rightKey}마다 한 줄`));
      const lost = step(n.id)?.lost.length || 0;
      if (c.how === 'inner') add(n, 'inner', lost ? '주의' : '제안', '짝이 없는 줄이 말없이 사라져요', lost ? `예시에서 ${step(at[n.id].from.left).rows.length}줄 가운데 ${lost}줄이 사라졌어요.` : `\`${c.leftKey}\`가 비었거나 오른쪽 표에 없으면 빠져요.`, '탈퇴한 회원의 주문처럼 짝이 없는 줄도 매출에는 들어가야 할 때가 많아요.', '짝이 없어도 왼쪽 줄은 남겨요', d => setConf(d, n.id, { how: 'left' }));
    }
    if (n.kind === 'filter') for (const [i, r] of c.rules.entries()) {
      if (r.op === 'null' || r.op === 'notnull' || c.rules.some(x => x.col === r.col && x.op === 'notnull')) continue;
      const blank = (step(at[n.id].from.in)?.rows || []).filter(x => x[r.col] === null).length;
      if (!blank) continue;
      if (r.op === '!=') add(n, `null-${r.col}`, '제안', `\`${r.col}\`가 빈 줄은 남아 있어요`, `예시에 ${blank}줄 있어요. “${r.value}가 아니다”에는 빈 값도 들어가요.`, 'SQL의 <>는 반대로 빈 줄을 버려요. 어느 쪽이 맞는지 정해 두어야 숫자가 안 엇갈려요.', '빈 줄도 빼요', d => setConf(d, n.id, { rules: [...c.rules, { col: r.col, op: 'notnull', value: '' }] }));
      else add(n, `nullout-${r.col}-${i}`, '제안', `\`${r.col}\`가 빈 줄은 함께 빠져요`, `예시에 ${blank}줄 있어요.`, '빈 값은 어떤 값과 견줘도 맞지 않는 것으로 쳐요.');
    }
    if (n.kind === 'filter') {
      const eq = {};
      c.rules.filter(r => r.op === '=').forEach(r => (eq[r.col] ||= new Set()).add(String(r.value)));
      const both = Object.entries(eq).find(([, v]) => v.size > 1);
      if (both) add(n, 'never', '위험', '아무 줄도 남지 않는 조건이에요', `\`${both[0]}\`가 ${[...both[1]].join('이면서 동시에 ')}일 수는 없어요.`, '조건은 모두 맞아야 남아요. 둘 중 하나면 되는 경우에는 “이 가운데 하나”를 쓰세요.', `“${[...both[1]].join(', ')} 가운데 하나”로 바꿔요`, d => setConf(d, n.id, { rules: [...c.rules.filter(r => !(r.col === both[0] && r.op === '=')), { col: both[0], op: 'in', value: [...both[1]].join(', ') }] }));
    }
    if (n.kind === 'dedupe' && !c.keys.some(k => /(^|_)id$|Id$|번호|code|uuid|email/i.test(k)) && !doc.edges.some(e => e.from === n.id && e.port === 'right' && c.keys.includes(doc.nodes.find(x => x.id === e.to).conf.rightKey))) {      // 합치기 전에 한 줄씩만 남기는 것은 일부러 하는 일
      const s = step(n.id);
      add(n, 'coarse', '주의', '서로 다른 줄까지 지울 수 있어요', s?.lost.length ? `\`${c.keys.join('`, `')}\`만 같으면 같은 줄로 쳐서, 예시 ${s.seen}줄이 ${s.rows.length}줄로 줄었어요.` : `\`${c.keys.join('`, `')}\`가 같다고 같은 줄은 아닐 수 있어요.`, '중복은 보통 번호(id)가 같은 줄이에요. 상태나 이름이 같은 것은 중복이 아니에요.', ...(cols(at[n.id].from.in).some(x => x.name === 'id') ? ['`id`가 같은 줄만 중복으로 봐요', d => setConf(d, n.id, { keys: ['id'] })] : []));
    }
    if (n.kind === 'group') for (const g of c.aggs) if (g.fn === 'mean' && before.some(x => x.kind === 'group' && x.conf.aggs.some(y => y.fn === 'mean' && y.as === g.col))) add(n, `meanmean-${g.as}`, '주의', '평균을 다시 평균 냈어요', '주문이 1건인 날과 100건인 날의 평균을 똑같이 쳐요. 전체 평균과 다른 값이 나와요.', '전체 평균은 합계와 건수를 따로 더한 뒤 나눠야 맞아요.');
    if (n.kind === 'group' && daily.length && c.keys.some(k => k.by === 'month')) add(n, 'month', '위험', '하루치만 읽고 달별로 묶었어요', '그날 하루의 합계가 “이번 달 합계”로 저장돼요.', '달별 합계는 그달 것을 모두 읽어야 맞아요. 날짜별로 저장해 두고, 달별은 그 표를 더해서 만드는 방법이 흔해요.', '날짜별로 묶어요', d => setConf(d, n.id, { keys: c.keys.map(k => (k.by === 'month' ? { ...k, by: 'day', as: k.as === 'month' ? 'day' : k.as } : k)) }));
    if (n.kind === 'group') for (const g of c.aggs) if (g.fn === 'mean') {
      const list = step(at[n.id].from.in)?.rows || [], blank = list.filter(r => r[g.col] === null).length;
      if (blank) add(n, `mean-${g.as}`, '제안', `평균에서 \`${g.col}\`가 빈 줄은 빠져요`, `예시에 ${blank}줄 있어요. 0으로 치는 것과 결과가 달라요.`, '“값이 없다”와 “0이다”는 다른 뜻이에요. 0이 맞다면 앞에서 채워 주세요.');
    }
    if (n.kind === 'table' && !c.day) {
      const day = (c.columns || []).find(x => x.kind === 'time') || (c.columns || []).find(x => x.kind === 'date' && /at$|on$|date|일$|날/.test(x.name)), ahead = around(doc, n.id), side = doc.edges.some(e => e.from === n.id && e.port === 'right');
      if (day && !side && !ahead.some(x => x.kind === 'save' && x.conf.mode === 'all') && !/^(users?|members?|products?|items|회원|상품)$/i.test(c.table)) add(n, 'whole', '주의', '돌릴 때마다 표를 전부 읽어요', '지금은 빨라도, 줄이 백만 개가 되면 매일 백만 줄을 다시 읽어요.', '계속 쌓이는 표는 새로 생긴 하루치만 읽는 것이 보통이에요 (증분 처리).', `\`${day.name}\` 기준으로 하루치만 읽어요`, d => setConf(d, n.id, { day: day.name }));
    }
    if (n.kind !== 'save' && saves.length && !around(doc, n.id).some(x => x.kind === 'save') && !doc.edges.some(e => e.from === n.id)) add(n, 'loose', '제안', '저장까지 이어지지 않았어요', '이 상자의 결과는 계산만 하고 버려져요.', '다 만든 뒤라면 지우거나 저장에 이어 주세요.');
  }
  const s = doc.schedule || {}, hour = +String(s.at || '06:00').slice(0, 2);
  const first = doc.nodes.find(n => readsDay(n) && ready(n));
  if (first && s.every !== 'none' && hour < 1) add(first, 'midnight', '제안', '자정 바로 뒤에 돌려요', `${s.at}에는 어제 데이터가 아직 다 안 들어왔을 수 있어요.`, '늦게 도착하는 데이터를 기다리려고 보통 새벽 몇 시간 뒤에 돌려요.', '새벽 3시로 바꿔요', d => ({ ...d, schedule: { ...d.schedule, at: '03:00' } }));
  return out.sort((a, b) => LEVEL[a.level] - LEVEL[b.level]);
}
