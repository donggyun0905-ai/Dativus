import { useCallback, useEffect, useRef, useState } from 'react';
import { authFetch } from '../api/axiosInstance';

const BASE = `${import.meta.env.VITE_AI_BASE_URL || ''}/api/v1/assistant/todos`;
const POLL_MS = 30_000;

async function call(path, options) {
  const res = await authFetch(BASE + path, options);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || body.detail || `오류 ${res.status}`);
  return body;
}

/** 할 일 목록과 알림. 화면이 열려 있는 동안 30초마다 시각이 된 것을 묻는다 */
export function useTodos() {
  const [items, setItems] = useState([]);
  const [alerts, setAlerts] = useState([]);
  const [error, setError] = useState('');
  const [permission, setPermission] = useState(() => (typeof Notification === 'undefined' ? 'unsupported' : Notification.permission));
  const busy = useRef(false);

  const refresh = useCallback(() =>
    call('').then(b => { setItems(b.items || []); setError(''); }).catch(() => setError('할 일을 불러오지 못했어요.')), []);

  useEffect(() => {
    const first = setTimeout(refresh, 0);
    window.addEventListener('dativus:todos-changed', refresh);
    const tick = async () => {
      if (busy.current) return;
      busy.current = true;
      try {
        const { items: due = [] } = await call('/due', { method: 'POST' });
        if (due.length) {
          setAlerts(prev => [...prev, ...due.map(d => ({ ...d, key: `${d.id}-${Date.now()}` }))]);
          refresh();
          if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
            for (const d of due) {
              try { new Notification('Dati 알림', { body: `${d.text}\n${d.when}`, icon: '/DATI.png', tag: `todo-${d.id}` }); } catch { /* 휴대폰 브라우저는 화면 알림만 */ }
            }
          }
        }
      } catch { /* 잠깐 끊김: 다음 번에 다시 */ } finally { busy.current = false; }
    };
    const soon = setTimeout(tick, 1500);
    const timer = setInterval(tick, POLL_MS);
    return () => { clearTimeout(first); clearTimeout(soon); clearInterval(timer); window.removeEventListener('dativus:todos-changed', refresh); };
  }, [refresh]);

  const run = async (fn) => {
    try { await fn(); setError(''); await refresh(); return true; }
    catch (e) { setError(e.message); return false; }
  };
  return {
    items, alerts, error, permission,
    add: (text) => run(() => call('', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) })),
    finish: (id) => run(() => call(`/${id}/done`, { method: 'POST' })),
    remove: (id) => run(() => call(`/${id}`, { method: 'DELETE' })),
    dismiss: (key) => setAlerts(prev => prev.filter(a => a.key !== key)),
    askPermission: () => Notification.requestPermission().then(setPermission),
  };
}
