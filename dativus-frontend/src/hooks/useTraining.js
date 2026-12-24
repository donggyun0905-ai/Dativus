import { useCallback, useEffect, useState } from 'react';
import { authFetch } from '../api/axiosInstance';

const BASE = `${import.meta.env.VITE_AI_BASE_URL || ''}/api/v1/assistant/training`;

async function call(path = '', options) {
  const res = await authFetch(BASE + path, options);
  if (!res.ok) throw new Error('요청을 처리하지 못했어요. 잠시 뒤 다시 해 주세요.');
  return res;
}

/** 학습 자료 고르기. 목록은 서버가 고른 후보, 넣기·빼기는 사람이 */
export function useTraining() {
  const [data, setData] = useState(null);      // { goal, candidates, kept }
  const [error, setError] = useState('');

  const load = useCallback(() => call().then(r => r.json()).then(d => { setData(d); setError(''); }).catch(e => setError(e.message)), []);
  useEffect(() => { const t = setTimeout(load, 0); return () => clearTimeout(t); }, [load]);

  const without = (d, id) => ({ ...d, candidates: d.candidates.filter(c => c.id !== id), kept: d.kept.filter(k => k.id !== id) });

  /** 넣기. 문제가 있으면 { problem, secrets }, 넣었으면 null */
  const keep = async (item, confirmed) => {
    try {
      const res = await (await call('', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: item.id || null, question: item.question, answer: item.answer, confirmed }),
      })).json();
      if (res.problem) return res;
      const saved = { id: res.id, question: item.question.trim(), answer: item.answer.trim() };
      setData(d => { const rest = without(d, res.id); return { ...rest, kept: [saved, ...rest.kept] }; });
      setError('');
      return null;
    } catch (e) { return { problem: e.message, secrets: [] }; }
  };
  const drop = async (id) => {
    try { await call(`/${id}`, { method: 'DELETE' }); setData(d => without(d, id)); setError(''); return true; }
    catch (e) { setError(e.message); return false; }
  };
  const download = async () => {
    try {
      const url = URL.createObjectURL(await (await call('/export')).blob());
      const a = document.createElement('a');
      a.href = url; a.download = `dati-training-${new Date().toLocaleDateString('sv')}.jsonl`; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) { setError(e.message); }
  };
  return { data, error, load, keep, drop, download };
}
