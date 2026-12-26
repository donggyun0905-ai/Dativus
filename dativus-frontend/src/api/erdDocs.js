import { authFetch } from './axiosInstance';

const BASE = `${import.meta.env.VITE_AI_BASE_URL || ''}/api/v1/assistant/erds`;

async function call(path = '', method = 'GET', body) {
  const res = await authFetch(BASE + path, { method, ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw Object.assign(new Error(typeof data?.detail === 'string' ? data.detail : '저장소에 연결하지 못했어요'), { status: res.status, now: data?.now });
  return data;
}

export const listErds = () => call().then(d => d.items);
export const createErd = (doc) => call('', 'POST', doc);
export const getErd = (id) => call(`/${id}`);
export const saveErd = (id, doc) => call(`/${id}`, 'PUT', doc);
export const reviewErd = (sql) => call('/review', 'POST', { sql });
export const askErd = (sql, say, picked) => call('/ask', 'POST', { sql, say, picked });
export const removeErd = (id) => call(`/${id}`, 'DELETE');
export const listVersions = (id) => call(`/${id}/versions`).then(d => d.items);
export const getVersion = (id, v) => call(`/${id}/versions/${v}`);
export const keepVersion = (id, label) => call(`/${id}/versions`, 'POST', { label });
