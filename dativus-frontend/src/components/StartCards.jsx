import { featuresFor } from '../utils/features';

/** 빈 대화방의 첫 화면: 할 수 있는 일을 카드로. 누르면 예시가 입력창에 채워진다 */
export default function StartCards({ isPrivate, onPick }) {
  return (
    <div style={{ margin: '36px auto 0', width: '100%', maxWidth: '680px' }}>
      <p style={{ textAlign: 'center', color: '#222', fontWeight: 'bold', fontSize: '17px', margin: 0 }}>이런 일을 할 수 있어요</p>
      <p style={{ textAlign: 'center', color: '#767676', fontSize: '13px', margin: '6px 0 18px' }}>
        카드를 누르면 예시가 입력창에 들어가요. 고쳐서 보내도 돼요.
      </p>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: '10px' }}>
        {featuresFor(isPrivate).map(f => (
          <button key={f.title} className="start-card" onClick={() => onPick(f.say)}>
            <span className="start-card-title"><span aria-hidden="true">{f.icon}</span> {f.title}</span>
            <span className="start-card-say">{f.say}</span>
          </button>
        ))}
      </div>
      <p style={{ textAlign: 'center', color: '#767676', fontSize: '12px', marginTop: '16px' }}>
        {isPrivate ? '이곳의 대화는 다른 팀원에게 보이지 않아요. ' : ''}언제든 “뭐 할 수 있어?”라고 물어보세요.
      </p>
    </div>
  );
}
