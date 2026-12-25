const LIMIT = 200000;   // Dativus_Ai/main.py의 table_sql 길이 제한과 같다

/** SQL을 물을 때, 앞 대화에서 내가 붙여 넣은 CREATE TABLE. 대화 기록은 400자로 잘려 가서 따로 온전히 보낸다. 없으면 빈 글자 */
export function tableSql(messages, query) {
  if (!/\b(?:SELECT|UPDATE|DELETE|INSERT|MERGE|SQL|QUERY)(?![A-Za-z])|쿼리/i.test(query || '')) return '';      // SQL을 봐 달라거나 짜 달라는 말
  const found = [];
  let size = 0;
  for (const m of [...(messages || [])].reverse()) {
    const text = m.sender === 'user' ? (m.text || m.content || '') : '';
    if (!/\bCREATE\s+TABLE\b/i.test(text)) continue;
    if (size + text.length > LIMIT) break;      // 중간에 자르지 않는다. 최근 것부터 들어가는 만큼
    size += text.length + 2;
    found.unshift(text);
  }
  return found.join('\n;');
}
