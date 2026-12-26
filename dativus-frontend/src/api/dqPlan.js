import { authFetch } from './axiosInstance';

const BASE = `${import.meta.env.VITE_AI_BASE_URL || ''}/api/v1/assistant/dq/`;

async function call(source, body) {
  const res = await authFetch(BASE + encodeURIComponent(source), body ? { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { method: 'GET' });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw Object.assign(new Error(typeof data?.detail === 'string' ? data.detail : '저장소에 연결하지 못했어요'), { status: res.status });
  return data;
}
export const getPlan = (source) => call(source).then(d => d.doc);
export const savePlan = (source, doc) => call(source, doc);
