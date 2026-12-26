import { authFetch } from './axiosInstance';

const BASE = `${import.meta.env.VITE_AI_BASE_URL || ''}/api/v1/assistant/pipes`;

async function call(path = '', method = 'GET', body) {
  const res = await authFetch(BASE + path, { method, ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw Object.assign(new Error(typeof data?.detail === 'string' ? data.detail : '저장소에 연결하지 못했어요'), { status: res.status, now: data?.now });
  return data;
}

export const listPipes = () => call().then(d => d.items);
export const createPipe = (body) => call('', 'POST', body);
export const getPipe = (id) => call(`/${id}`);
export const savePipe = (id, body) => call(`/${id}`, 'PUT', body);
export const askPipe = (say, tables) => call('/ask', 'POST', { say, tables });
export const removePipe = (id) => call(`/${id}`, 'DELETE');
export const pipeFlow = () => call('/flow').then(d => d.items || []);
