import { isRefreshRejection } from './refreshRejection.js';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || '';

// 갱신은 한 번에 하나만 (여러 요청이 동시에 만료를 만나도 refresh는 한 번)
let refreshing = null;

async function tryRefreshToken() {
  const refreshToken = localStorage.getItem('refresh_token');
  if (!refreshToken) throw new Error('refresh_token 없음');

  const response = await fetch(`${API_BASE_URL}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refresh_token: refreshToken }),
  });

  if (!response.ok) {
    const body = await response.json().catch(() => null);
    if (isRefreshRejection(response.status, body)) {
      // 다른 탭이 그사이 갱신했으면(보낸 refresh_token이 이미 바뀜) 그 탭이 받은 새 토큰을 쓴다
      if (localStorage.getItem('refresh_token') !== refreshToken && localStorage.getItem('token')) {
        return localStorage.getItem('token');
      }
      // 토큰이 정말 거절됨 → 다시 로그인
      localStorage.removeItem('token');
      localStorage.removeItem('refresh_token');
      window.location.href = '/login';
      throw new Error('토큰 갱신 거절');
    }
    // 서버 재시작 중 등 잠깐 안 되는 것 → 로그인은 그대로 두고 다음 요청에서 다시 시도
    throw new Error(`토큰 갱신 잠시 실패 (${response.status})`);
  }

  const data = await response.json();
  localStorage.setItem('token', data.access_token);
  localStorage.setItem('refresh_token', data.refresh_token);
  return data.access_token;
}

function refreshOnce() {
  if (!refreshing) {
    refreshing = tryRefreshToken().finally(() => { refreshing = null; });
  }
  return refreshing;
}

// JWT 안의 만료 시각(초). 읽을 수 없으면 null
export function tokenExpiry(token) {
  try {
    const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const exp = JSON.parse(atob(part.padEnd(part.length + (4 - part.length % 4) % 4, '='))).exp;
    return typeof exp === 'number' ? exp : null;
  } catch {
    return null;
  }
}

// 곧 만료될(60초 이내) 토큰이면 먼저 갱신해서 돌려준다.
// 웹을 몇 시간 그냥 두었다가 채팅을 보내도 바로 동작하게 (2026-12-13)
export async function getValidToken() {
  const token = localStorage.getItem('token');
  if (!token) return null;
  const exp = tokenExpiry(token);
  if (exp !== null && exp - Date.now() / 1000 > 60) return token;
  if (!localStorage.getItem('refresh_token')) return token;
  try {
    return await refreshOnce();
  } catch {
    return token;
  }
}

// 토큰을 붙여 보내고, 401이면 한 번 갱신 후 다시 보낸다. FastAPI(AI 서버)용 fetch에도 쓴다
export async function authFetch(url, options = {}) {
  const token = await getValidToken();
  const withToken = (t) => ({
    ...options,
    headers: { ...(options.headers || {}), ...(t ? { Authorization: `Bearer ${t}` } : {}) },
  });
  let response = await fetch(url, withToken(token));
  if (response.status === 401 && localStorage.getItem('refresh_token')) {
    try {
      const newToken = await refreshOnce();
      response = await fetch(url, withToken(newToken));
    } catch {
      // 거절이면 tryRefreshToken이 로그인 화면으로 보낸다. 잠깐 실패면 원래 응답을 그대로 돌려준다
    }
  }
  return response;
}

// 탭으로 돌아올 때 미리 갱신해 둔다 (몇 시간 뒤 돌아와도 첫 요청이 바로 되게)
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') getValidToken();
  });
}

function fetchWithAuth(url, options = {}) {
  return authFetch(url, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...options.headers },
  });
}

export const apiClient = {
  get: (endpoint) =>
    fetchWithAuth(`${API_BASE_URL}${endpoint}`),

  post: (endpoint, data) =>
    fetchWithAuth(`${API_BASE_URL}${endpoint}`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  put: (endpoint, data) =>
    fetchWithAuth(`${API_BASE_URL}${endpoint}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),

  delete: (endpoint) =>
    fetchWithAuth(`${API_BASE_URL}${endpoint}`, {
      method: 'DELETE',
    }),

  logout: async () => {
    const refreshToken = localStorage.getItem('refresh_token');
    if (refreshToken) {
      await fetch(`${API_BASE_URL}/api/v1/auth/logout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: refreshToken }),
      }).catch(() => {});
    }
    localStorage.clear();
    window.location.href = '/login';
  },
};
