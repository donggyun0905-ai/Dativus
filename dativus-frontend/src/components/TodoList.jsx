import { useState } from 'react';

/** 왼쪽 "할 일" 칸: 적기, 끝냄, 지우기 */
export default function TodoList({ todos }) {
  const [text, setText] = useState('');
  const submit = async (e) => {
    e.preventDefault();
    if (text.trim() && await todos.add(text)) setText('');
  };
  return (
    <>
      <form onSubmit={submit} style={{ display: 'flex', gap: '6px' }}>
        <input value={text} onChange={e => setText(e.target.value)} maxLength={200} aria-label="새 할 일" placeholder="예: 내일 3시 회의"
          style={{ flex: 1, minWidth: 0, padding: '8px 10px', borderRadius: '8px', border: '1px solid #ddd', fontSize: '13px', background: '#fff', color: '#111' }} />
        <button type="submit" style={{ padding: '0 12px', borderRadius: '8px', border: 'none', background: '#111', color: '#fff', fontSize: '13px', cursor: 'pointer', whiteSpace: 'nowrap' }}>적기</button>
      </form>
      {todos.error && <p role="alert" style={{ margin: 0, fontSize: '12px', color: '#b91c1c' }}>{todos.error}</p>}
      {todos.items.length > 0 && (
        <ul className="todo-list">
          {todos.items.map(t => (
            <li key={t.id}>
              <button className="todo-check" title={t.repeat ? '이번 것 끝냄 (다음 알림은 그대로)' : '끝냄'} aria-label={`${t.text} 끝냄`} onClick={() => todos.finish(t.id)} />
              <span className="todo-text">
                {t.text}
                {t.when && <span className={t.late ? 'todo-when late' : 'todo-when'}>{t.repeat ? '🔁 ' : t.timed ? '🔔 ' : ''}{t.when}{t.late ? ' · 지남' : ''}</span>}
              </span>
              <button className="todo-x" title="지우기" aria-label={`${t.text} 지우기`} onClick={() => todos.remove(t.id)}>✕</button>
            </li>
          ))}
        </ul>
      )}
      {todos.permission === 'default' && todos.items.some(t => t.timed) && (
        <button onClick={todos.askPermission} style={{ padding: '7px', borderRadius: '8px', border: '1px solid #d5d5ea', background: '#f8f8ff', color: '#4338ca', fontSize: '12px', cursor: 'pointer' }}>
          다른 창을 볼 때도 알림 받기
        </button>
      )}
    </>
  );
}
