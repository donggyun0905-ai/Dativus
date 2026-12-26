/** 실험실이 멈췄을 때: 어느 검사 때문인지도 말한다 */
export default function Failed({ out, checks = [] }) {
  const why = checks.find(c => c.own && out.sql?.includes(c.sql.slice(-60)));
  return <div className="gym-verdict no" role="alert"><b>{why ? `“${why.title}” 검사를 돌리지 못했어요` : '돌려 보지 못했어요'}</b><p>{out.error.say}{why && ' ERD가 바뀌었다면 “검사 고르기”에서 그 검사를 지우거나 다시 만들어 주세요.'}</p><pre>{out.error.raw}</pre></div>;
}
