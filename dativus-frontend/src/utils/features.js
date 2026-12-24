// 첫 화면 카드와 입력창 예시. Dativus_Ai/ai_core/guide.py와 같은 목록이다 (한쪽을 고치면 다른 쪽도, 테스트가 확인)
// privateOnly: 나만 보는 자료를 쓰는 기능이라 개인 공간에서만 보인다
export const FEATURES = [
  { icon: '✅', title: '할 일·알림', say: '내일 3시에 회의 알려줘', privateOnly: true },
  { icon: '🌅', title: '오늘 브리핑', say: '오늘 브리핑 해줘', privateOnly: true },
  { icon: '📅', title: '내가 한 일 돌아보기', say: '어제 내가 뭐 했지?', privateOnly: true },
  { icon: '⚖️', title: '둘 중 골라 주기', say: 'React랑 Vue 중 뭐가 나아?' },
  { icon: '🗓️', title: '계획 짜기', say: '3개월 영어 공부 계획 짜줘' },
  { icon: '🧩', title: 'ERD 그리고 봐주기', say: '회원, 상품, 주문이 있는 쇼핑몰 ERD 그려줘' },
  { icon: '🔎', title: 'SQL 봐주기', say: "이 SQL 봐줘: SELECT * FROM orders WHERE DATE(created_at) = '2026-12-01'" },
  { icon: '🚰', title: '데이터 흐름 봐주기', say: '주문을 Kafka로 받아서 ClickHouse에 넣을 거야. 문제 없을까?' },
  { icon: '⚙️', title: '설정 파일 봐주기', say: 'acks=1\nenable.auto.commit=true\n이 Kafka 설정 괜찮아?' },
  { icon: '🪶', title: '나만의 도우미', say: '영어 메일 고쳐 주는 도우미 만들어줘', privateOnly: true },
  { icon: '🔗', title: '링크 요약', say: 'https://ko.wikipedia.org/wiki/파이썬 요약해줘' },
  { icon: '📄', title: '내 문서에 물어보기', say: '올린 문서 기준으로 핵심만 알려줘' },
  { icon: '🎬', title: '영화·책·노래 추천', say: '친구랑 볼 영화 추천해줘' },
  { icon: '💻', title: '코드 짜기·오류 풀기', say: '파이썬으로 파일 이름 한꺼번에 바꾸는 코드 짜줘' },
  { icon: '🧮', title: '날짜·계산', say: '크리스마스까지 며칠 남았어?' },
];

export const featuresFor = (isPrivate) => FEATURES.filter(f => isPrivate || !f.privateOnly);

/** 입력창 안내 글: 예시를 돌아가며 */
export function placeholderAt(i, isPrivate) {
  const list = featuresFor(isPrivate).filter(f => f.say.length <= 26);
  return `예: ${list[((i % list.length) + list.length) % list.length].say}`;
}

/** 마지막 답 아래 "이어서" 버튼 1~2개. 누르면 입력창에 채워진다 (바로 보내지 않는다).
 * 앞 대화를 봐야 아는 말("고른 이유 더")은 작은 모델이 엉뚱하게 답해서(12/24 시험), 그것만으로 뜻이 통하는 질문을 만든다 */
export function nextSteps(query, answer) {
  const q = (query || '').trim(), a = answer || '';
  if (!q || a.length < 30) return [];
  if (/\|\s*단계\s*\|/.test(a)) {
    const m = q.match(/(\d+)\s*개월/);
    const shorter = m && +m[1] <= 6 ? [q.replace(m[0], `${+m[1] * 2}주`)] : [];
    return ['1단계를 더 자세히 알려줘', ...shorter];
  }
  const pick = a.match(/\*\*추천:\*\*\s*([^.\n—]{1,20}?)\s*(?:[.\n—]|$)/);
  if (pick) return [`${pick[1]} 단점은 뭐야?`];
  const url = q.match(/https?:\/\/\S+/);
  if (url && !/세\s*줄/.test(q)) return [`${url[0]} 세 줄로 요약해줘`];
  return [];
}
