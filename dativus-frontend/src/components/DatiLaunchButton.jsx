// 웹에서 'Dati 켜기': 일회용 코드를 받아 dativus:// 링크로 데스크톱 Dati를 열고 같은 계정으로 로그인시킨다.
// 앱이 코드를 받아 갔는지 서버에 물어보고, 몇 초 안에 안 받아 가면 Dati가 없는 것으로 보고 설치 창을 띄운다.
import { useEffect, useRef, useState } from 'react';
import { apiClient } from '../api/axiosInstance';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || window.location.origin;
// 같은 주소로 서비스할 때는 nginx의 /ai/ 입구로 FastAPI에 닿는다 (nginx.conf)
const AI_BASE_URL = import.meta.env.VITE_AI_BASE_URL || `${window.location.origin}/ai`;
// 기본은 같은 서버의 /download/ (nginx). 파일이 없으면 '준비 중'으로 보여 준다
const DOWNLOAD_URL = import.meta.env.VITE_DATI_DOWNLOAD_URL || '/download/Dati-setup.exe';
const INSTALL_AFTER_MS = 8000; // 브라우저의 "Dati 열기" 확인을 누를 시간까지 감안
const POLL_MS = 1000;
const GIVE_UP_MS = 120000; // 코드 수명과 같다

function datiLink(code, api = API_BASE_URL, ai = AI_BASE_URL) {
  const q = new URLSearchParams({ code, api, ai });
  return `dativus://login?${q.toString()}`;
}

async function codeStatus(code) {
  const res = await apiClient.get(`/api/v1/auth/desktop-code/status?code=${encodeURIComponent(code)}`);
  if (!res.ok) return 'unknown';
  const data = await res.json();
  return data.status;
}

export default function DatiLaunchButton() {
  const [state, setState] = useState('idle'); // idle | opening | opened | error
  const [installOpen, setInstallOpen] = useState(false);
  const [error, setError] = useState('');
  const [installer, setInstaller] = useState(null); // null(확인 전) | true | false
  const timer = useRef(null);
  const [desktop, setDesktop] = useState(null); // { connected, lastSeenMinutes } — 이 계정에 Dati가 연결돼 있는지

  // 열 때와 1분마다: 연결된 Dati가 있으면 버튼 아래에 '연결됨'을 보여 준다
  useEffect(() => {
    let alive = true;
    const load = () => apiClient.get('/api/v1/auth/desktop/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (alive) setDesktop(d); })
      .catch(() => {});
    load();
    const t = setInterval(load, 60000);
    return () => { alive = false; clearInterval(t); };
  }, [state]);

  useEffect(() => {
    if (!installOpen || installer !== null) return;
    fetch(DOWNLOAD_URL, { method: 'HEAD' })
      .then((r) => setInstaller(r.ok && !(r.headers.get('content-type') || '').includes('text/html')))
      .catch(() => setInstaller(false));
  }, [installOpen, installer]);

  const stop = () => { if (timer.current) clearTimeout(timer.current); timer.current = null; };
  useEffect(() => stop, []);

  const watch = (code, started) => {
    timer.current = setTimeout(async () => {
      let s = 'pending';
      try { s = await codeStatus(code); } catch { /* 잠깐 끊겨도 계속 본다 */ }
      const waited = Date.now() - started;
      if (s === 'used') {
        setState('opened'); setInstallOpen(false); stop();
        setTimeout(() => setState('idle'), 4000);
        return;
      }
      if (s !== 'pending' || waited > GIVE_UP_MS) { setState('idle'); stop(); return; }
      if (waited >= INSTALL_AFTER_MS) setInstallOpen(true);
      watch(code, started);
    }, POLL_MS);
  };

  const launch = async () => {
    stop();
    setState('opening'); setError(''); setInstallOpen(false);
    try {
      const res = await apiClient.post('/api/v1/auth/desktop-code', {});
      const data = await res.json();
      if (!res.ok || !data.code) throw new Error(data.error || '코드를 받지 못했어요');
      window.location.href = datiLink(data.code);
      watch(data.code, Date.now());
    } catch (e) {
      setError(String(e.message || e)); setState('error');
    }
  };

  const closeInstall = () => { setInstallOpen(false); stop(); setState('idle'); };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
      <button
        onClick={launch}
        disabled={state === 'opening'}
        style={{
          width: '100%', padding: '9px', borderRadius: '8px', border: 'none',
          background: '#1f1f2e', color: '#fff', cursor: 'pointer', fontSize: '12px', fontWeight: '700',
        }}
      >{state === 'opening' ? 'Dati 여는 중…' : state === 'opened' ? 'Dati가 열렸어요' : 'Dati 켜기'}</button>
      {state === 'error' && <div style={{ fontSize: '11px', color: '#e53935' }}>{error}</div>}
      {desktop?.connected && state !== 'opening' && (
        <div style={{ fontSize: '11px', color: '#16a34a', textAlign: 'center' }}>
          ● Dati 연결됨{desktop.lastSeenMinutes <= 60 ? '' : ` · ${Math.round(desktop.lastSeenMinutes / 60)}시간 전 접속`}
        </div>
      )}

      {installOpen && (
        <div
          role="dialog" aria-modal="true" aria-label="Dati 설치"
          onClick={closeInstall}
          style={{
            position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 1000,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: 'min(380px, 90vw)', background: '#fff', borderRadius: '14px', padding: '22px',
              boxShadow: '0 10px 40px rgba(0,0,0,0.25)', display: 'flex', flexDirection: 'column', gap: '12px',
            }}
          >
            <div style={{ fontSize: '16px', fontWeight: 700, color: '#1f1f2e' }}>Dati가 아직 없는 것 같아요</div>
            <div style={{ fontSize: '13px', color: '#555', lineHeight: 1.6 }}>
              설치하고 나서 'Dati 켜기'를 한 번 더 누르면 지금 계정으로 바로 로그인돼요.
              브라우저가 "Dati 열기"를 물어보고 있다면 허용을 눌러 주세요. 열리면 이 창은 저절로 닫혀요.
            </div>
            {installer ? (
              <a
                href={DOWNLOAD_URL} download
                style={{
                  textAlign: 'center', padding: '11px', borderRadius: '10px', background: '#5b5bd6',
                  color: '#fff', fontWeight: 700, fontSize: '14px', textDecoration: 'none',
                }}
              >Dati 설치하기</a>
            ) : (
              <div style={{ fontSize: '13px', color: '#999' }}>{installer === null ? '설치 파일 확인 중…' : '설치 파일을 준비하고 있어요.'}</div>
            )}
            <div style={{ display: 'flex', gap: '8px' }}>
              <button onClick={launch} style={{ flex: 1, padding: '9px', borderRadius: '8px', border: '1px solid #ddd', background: '#fff', cursor: 'pointer', fontSize: '12px' }}>
                설치했어요, 다시 켜기
              </button>
              <button onClick={closeInstall} style={{ flex: 1, padding: '9px', borderRadius: '8px', border: '1px solid #ddd', background: '#fff', cursor: 'pointer', fontSize: '12px' }}>
                닫기
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
