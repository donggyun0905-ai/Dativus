import { authFetch } from './axiosInstance';

const BASE = `${import.meta.env.VITE_AI_BASE_URL || ''}/api/v1/assistant/boards`;

async function call(path = '', method = 'GET', body) {
  const res = await authFetch(BASE + path, { method, ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw Object.assign(new Error(typeof data?.detail === 'string' ? data.detail : '저장소에 연결하지 못했어요'), { status: res.status });
  return data;
}
export const listBoards = () => call().then(d => d.items);
export const createBoard = (body) => call('', 'POST', body);
export const getBoard = (id) => call(`/${id}`);
export const saveBoard = (id, body) => call(`/${id}`, 'PUT', body);
export const removeBoard = (id) => call(`/${id}`, 'DELETE');
