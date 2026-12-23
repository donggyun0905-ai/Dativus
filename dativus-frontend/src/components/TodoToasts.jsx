/** 시각이 된 알림: 오른쪽 위에 닫을 때까지 */
export default function TodoToasts({ todos }) {
  if (!todos.alerts.length) return null;
  return (
    <div role="alert" style={{ position: 'fixed', top: '60px', right: '16px', zIndex: 2100, display: 'flex', flexDirection: 'column', gap: '8px', width: 'min(320px, calc(100vw - 32px))' }}>
      {todos.alerts.map(a => (
        <div key={a.key} style={{ background: '#fff', border: '1px solid #c7c7ee', borderLeft: '4px solid #6366f1', borderRadius: '10px', padding: '12px 14px', boxShadow: '0 6px 24px rgba(0,0,0,0.14)' }}>
          <div style={{ fontSize: '12px', color: '#6b6b6b' }}>🔔 {a.when}</div>
          <div style={{ fontSize: '15px', fontWeight: 700, color: '#111', margin: '3px 0 10px', overflowWrap: 'anywhere' }}>{a.text}</div>
          <div style={{ display: 'flex', gap: '8px' }}>
            {!a.repeat && <button className="next-step" onClick={() => { todos.finish(a.id); todos.dismiss(a.key); }}>끝냈어요</button>}
            <button className="next-step" onClick={() => todos.dismiss(a.key)}>{a.repeat ? '알겠어요' : '닫기'}</button>
          </div>
        </div>
      ))}
    </div>
  );
}
