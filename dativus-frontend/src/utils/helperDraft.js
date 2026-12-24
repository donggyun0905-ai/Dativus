/** 시험 결과를 한 줄로. 숫자는 서버가 잰 그대로만 말한다 */
export function examLine(numbers) {
  if (!numbers?.questions) return '';
  const { questions, kept, base, helper } = numbers;
  const change = helper > base ? `지금 답보다 정한 방식을 더 잘 지켰어요 (${Math.round(base * 100)}% → ${Math.round(helper * 100)}%)` : '지금 답과 비슷했어요';
  return `질문 ${questions}개로 시험해 ${kept}개에서 정한 방식을 모두 지켰어요. ${change}.`;
}
