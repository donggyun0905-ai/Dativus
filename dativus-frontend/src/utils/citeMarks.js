// 문장마다 출처 — 서버가 보낸 [CITES]의 문장을 답 글에서 찾아 끝에 표시를 붙인다.
// 표시는 마크다운 링크(#cite-n, #cite-check)로 넣고, MessageBubble의 a 요소가 작은 글씨로 그린다.

export const CITE_HREF = '#cite-';

function markFor(s) {
  if (s.verdict === 'check') return ` [확인 필요](${CITE_HREF}check)`;
  if (s.cite && s.cite.length) return s.cite.map(n => ` [${n}](${CITE_HREF}${n})`).join('');
  return '';
}

// 답 글(text)에 표시를 넣은 글을 돌려준다. 표 줄·코드 블록 안은 건드리지 않는다.
export function addCiteMarks(text, cites) {
  if (!text || !cites || !Array.isArray(cites.sentences) || cites.sentences.length === 0) return text || '';
  const fence = String.fromCharCode(96, 96, 96);
  // 코드 블록 범위 (그 안에서 찾은 문장은 무시)
  const blocks = [];
  for (let i = text.indexOf(fence); i !== -1;) {
    const end = text.indexOf(fence, i + 3);
    if (end === -1) { blocks.push([i, text.length]); break; }
    blocks.push([i, end + 3]);
    i = text.indexOf(fence, end + 3);
  }
  const inBlock = (pos) => blocks.some(([a, b]) => pos >= a && pos < b);

  const inserts = [];
  let cursor = 0;
  for (const s of cites.sentences) {
    const mark = markFor(s);
    if (!mark || !s.text || s.text.trim().startsWith('|')) continue;
    let at = text.indexOf(s.text, cursor);
    while (at !== -1 && inBlock(at)) at = text.indexOf(s.text, at + 1);
    if (at === -1) continue;
    const end = at + s.text.length;
    inserts.push([end, mark]);
    cursor = end;
  }
  let out = text;
  for (const [pos, mark] of inserts.sort((a, b) => b[0] - a[0])) {
    out = out.slice(0, pos) + mark + out.slice(pos);
  }
  return out;
}

export function citeKind(kind) {
  return { doc: '문서', web: '웹 검색', link: '링크 원문', tool: '도구 결과', memory: '내 기록' }[kind] || '자료';
}
