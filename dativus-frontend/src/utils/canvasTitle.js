// 캔버스 제목이 "표"처럼 뭉뚱그린 이름이면 질문에서 제목을 만든다
// 예: "React랑 Vue 중 관리자 페이지에 뭐가 나아?" → "React vs Vue 관리자 페이지"
const GENERIC = new Set(['', '표', '데이터 대시보드', 'table', '대시보드', '비교표']);

export function isGenericTitle(title) {
  return GENERIC.has(String(title ?? '').trim().toLowerCase());
}

const ASK_TAIL = /\s*(중에서|중에|중)?\s*(뭐가|무엇이|어떤 게|어떤게|어느 게|어느게|어떤 것이|뭘|무엇을)?\s*(더\s*)?(나아|낫나|좋아|좋을까|나을까|좋나|맞아)?\s*(요)?\s*\??$/;
const REQUEST_TAIL = /\s*(을|를)?\s*(비교|정리|추천|요약|설명|분석)?\s*(해\s*줘|해\s*주세요|해\s*줄래|해\s*봐|하면|좀)\s*[.?!]*$/;

export function titleFromQuery(query, max = 40) {
  let q = String(query ?? '')
    .replace(/^\[skip\]\s*/i, '')
    .replace(/\s*\[추가 정보:[^\]]*\]\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!q) return '';
  // "A랑 B 중", "A와 B 중", "A하고 B 중" → "A vs B"
  q = q.replace(/^(.+?)\s*(?:랑|이랑|와|과|하고)\s+(.+?)\s+(?:중에서|중에|중)\s*/, '$1 vs $2 ');
  for (let i = 0; i < 3; i++) {
    const before = q;
    q = q.replace(REQUEST_TAIL, '').replace(ASK_TAIL, '').replace(/[.?!\s]+$/, '').trim();
    if (q === before) break;
  }
  // 마지막 낱말에 붙은 조사 떼기 ("관리자 페이지에" → "관리자 페이지")
  // 이·가·의·는처럼 낱말 끝 글자와 헷갈리는 것("차이", "회의")은 떼지 않는다
  q = q.replace(/(에서는|에서|에게|에는|에|을|를)$/, '').trim();
  if (q.length > max) q = q.slice(0, max - 1).trimEnd() + '…';
  return q;
}

// 대시보드(캔버스 데이터)의 뭉뚱그린 제목을 질문으로 바꾼다. 원래 값은 고치지 않고 새 객체를 돌려준다
export function withQueryTitle(dashboard, query) {
  if (!dashboard || typeof dashboard !== 'object') return dashboard;
  const t = titleFromQuery(query);
  if (!t) return dashboard;
  const out = { ...dashboard };
  if (isGenericTitle(out.title)) out.title = t;
  if (Array.isArray(out.charts) && out.charts.length === 1 && isGenericTitle(out.charts[0]?.title)) {
    out.charts = [{ ...out.charts[0], title: t }];
  }
  return out;
}
