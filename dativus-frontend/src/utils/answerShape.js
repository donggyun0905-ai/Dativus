// 답에 "표로 만들 내용"이 있는지 (답 아래 '표로 보기' 버튼을 붙일지)
// 한 줄 인사·안내("안녕하세요", "오늘 활동 기록이 없어요")에는 붙이지 않는다.
// 붙이는 경우: 마크다운 표가 있거나, 목록 항목이 3개 이상이거나, 숫자가 든 줄이 3줄 이상일 때
export function hasTableableContent(text) {
  if (!text || typeof text !== 'string') return false;
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  // 마크다운 표: | a | b | 다음 줄에 |---|---|
  for (let i = 0; i + 1 < lines.length; i++) {
    if (lines[i].startsWith('|') && /^\|?\s*:?-{2,}/.test(lines[i + 1])) return true;
  }
  const listItems = lines.filter(l => /^([-*•]|\d+[.)])\s+\S/.test(l)).length;
  if (listItems >= 3) return true;
  const numberLines = lines.filter(l => /\d/.test(l.replace(/^\d+[.)]\s+/, ''))).length;
  return numberLines >= 3;
}
