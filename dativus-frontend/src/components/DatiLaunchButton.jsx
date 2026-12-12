// 웹에서 'Dati 켜기': 일회용 코드를 받아 dativus:// 링크로 데스크톱 Dati를 열고 같은 계정으로 로그인시킨다.
// 앱이 없으면 브라우저가 아무것도 안 하므로, 잠시 뒤 설치 안내를 보여 준다.
import { useState } from 'react';
import { apiClient } from '../api/axiosInstance';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || window.location.origin;
// 같은 주소로 서비스할 때는 nginx의 /ai/ 입구로 FastAPI에 닿는다 (nginx.conf)
const AI_BASE_URL = import.meta.env.VITE_AI_BASE_URL || `${window.location.origin}/ai`;
const DOWNLOAD_URL = import.meta.env.VITE_DATI_DOWNLOAD_URL || '';

function datiLink(code, api = API_BASE_URL, ai = AI_BASE_URL) {
  const q = new URLSearchParams({ code, api, ai });
  return `dativus://login?${q.toString()}`;
}

export default function DatiLaunchButton() {
  const [state, setState] = useState('idle'); // idle | opening | maybe-missing | error
  const [error, setError] = useState('');

  const launch = async () => {
    setState('opening'); setError('');
    try {
      const res = await apiClient.post('/api/v1/auth/desktop-code', {});
      const data = await res.json();
      if (!res.ok || !data.code) throw new Error(data.error || '코드를 받지 못했어요');
      // 앱이 열리면 브라우저 창이 포커스를 잃는다. 1.5초 안에 그런 일이 없으면 설치 안내
      let left = false;
      const onBlur = () => { left = true; };
      window.addEventListener('blur', onBlur, { once: true });
      window.location.href = datiLink(data.code);
      setTimeout(() => {
        window.removeEventListener('blur', onBlur);
        setState(left ? 'idle' : 'maybe-missing');
      }, 1500);
    } catch (e) {
      setError(String(e.message || e)); setState('error');
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
      <button
        onClick={launch}
        disabled={state === 'opening'}
        style={{
          width: '100%', padding: '9px', borderRadius: '8px', border: 'none',
          background: '#1f1f2e', color: '#fff', cursor: 'pointer', fontSize: '12px', fontWeight: '700',
        }}
      >{state === 'opening' ? 'Dati 여는 중…' : 'Dati 켜기'}</button>
      {state === 'maybe-missing' && (
        <div style={{ fontSize: '11px', color: '#666', lineHeight: 1.5 }}>
          브라우저가 "Dati 열기"를 물으면 허용해 주세요. 그래도 안 열리면 Dati가 설치되지 않은 거예요.{' '}
          {DOWNLOAD_URL
            ? <a href={DOWNLOAD_URL} style={{ color: '#5b5bd6', fontWeight: 600 }}>Dati 설치하기</a>
            : <span>(설치 파일 준비 중)</span>}
        </div>
      )}
      {state === 'error' && <div style={{ fontSize: '11px', color: '#e53935' }}>{error}</div>}
    </div>
  );
}
