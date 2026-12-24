import { useCallback, useEffect, useState } from 'react';
import { apiClient, authFetch } from '../api/axiosInstance';

const BASE = `${import.meta.env.VITE_AI_BASE_URL || ''}/api/v1/assistant/helpers`;

/** Dativus가 만들어 시험한 도우미 초안. 켜기를 눌러야 에이전트로 저장된다 */
export function useHelperDrafts(userId, onAgentsChanged) {
  const [items, setItems] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(null);

  const refresh = useCallback(() =>
    authFetch(BASE).then(r => (r.ok ? r.json() : null)).then(b => { if (b) setItems(b.items || []); }).catch(() => {}), []);

  useEffect(() => {
    const first = setTimeout(refresh, 0);
    window.addEventListener('dativus:todos-changed', refresh);   // 비서 담당이 답하면 (도우미 만들어줘)
    return () => { clearTimeout(first); window.removeEventListener('dativus:todos-changed', refresh); };
  }, [refresh]);

  // 만드는 중일 때만 자주 본다
  const making = items.some(i => i.status === 'queued');
  useEffect(() => {
    const timer = setInterval(refresh, making ? 10_000 : 10 * 60_000);
    return () => clearInterval(timer);
  }, [making, refresh]);

  const decide = async (draft, on) => {
    if (busy) return;
    setBusy(draft.id); setError('');
    try {
      if (on) {
        const saved = await apiClient.post('/api/v1/agents', {
          userId, name: draft.name, description: draft.description, agentType: 'LOCAL', threshold: draft.threshold,
        });
        if (!saved.ok) throw new Error();
      }
      // 켠 것은 이미 저장됐으니, 초안 정리가 실패해도 목록에서는 뺀다
      const res = await authFetch(`${BASE}/${draft.id}/decide`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on }),
      }).catch(() => null);
      if (!on && !res?.ok) throw new Error();
      setItems(prev => prev.filter(i => i.id !== draft.id));
      if (on) onAgentsChanged?.();
    } catch {
      setError(on ? '켜지 못했어요. 잠시 뒤 다시 눌러 주세요.' : '정리하지 못했어요. 잠시 뒤 다시 눌러 주세요.');
    } finally { setBusy(null); }
  };
  return { items, error, busy, decide };
}
