// 갱신(/auth/refresh) 실패가 "토큰이 정말 거절됨"인지 판단한다.
// 서버가 400·401로 답하고 본문이 우리 서버 형식 {"error": "..."}일 때만 거절이다.
// 서버 재시작 중의 502·503, 터널·방화벽의 403, 429(너무 잦음), HTML 응답은 잠깐 안 되는 것으로 본다
// → 로그인을 지우지 않고 다음 요청에서 다시 시도한다. (Dati session.rs의 is_rejection과 같은 규칙)
export function isRefreshRejection(status, body) {
  return (status === 400 || status === 401)
    && body !== null && typeof body === 'object' && typeof body.error === 'string';
}
