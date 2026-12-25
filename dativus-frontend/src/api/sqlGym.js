import { authFetch } from './axiosInstance';

const BASE = `${import.meta.env.VITE_AI_BASE_URL || ''}/api/v1/assistant/gym`;

async function call(path = '', method = 'GET', body) {
  const res = await authFetch(BASE + path, { method, ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw Object.assign(new Error(typeof data?.detail === 'string' ? data.detail : '저장소에 연결하지 못했어요'), { status: res.status });
  return data;
}

export const listTries = () => call().then(d => d.items);
export const keepTry = (body) => call('', 'POST', body);
export const reviewSql = (sql, ddl) => call('/review', 'POST', { sql, ddl }).then(d => d.items);
