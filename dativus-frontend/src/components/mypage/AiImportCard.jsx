// 다른 AI(ChatGPT·Claude)와 나눈 대화를 Dati 기억으로 가져오기 (P5)
import { useEffect, useRef, useState } from 'react';
import { fetchWithAuth } from '../../api/axiosInstance';

const AI_BASE_URL = import.meta.env.VITE_AI_BASE_URL || '';

const STATE_TEXT = {
  queued: '올리는 중…',
  reading: '파일 읽는 중…',
  running: '기억으로 옮기는 중…',
};

const card = { background: '#fff', borderRadius: '14px', padding: '28px', border: '1px solid #eee' };
const btn = { padding: '8px 14px', borderRadius: '8px', border: '1px solid #ddd', background: '#fff', cursor: 'pointer', fontSize: '12px', fontWeight: 600 };

export default function AiImportCard() {
  const [job, setJob] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef(null);
  const poll = useRef(null);

  useEffect(() => () => clearTimeout(poll.current), []);

  const watch = (id) => {
    poll.current = setTimeout(async () => {
      try {
        const res = await fetchWithAuth(`${AI_BASE_URL}/api/v1/memory/import/${id}`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || '상태를 못 읽었어요');
        setJob(data);
        if (data.state === 'done' || data.state === 'error') { setBusy(false); return; }
      } catch (e) {
        setError(String(e.message || e)); setBusy(false); return;
      }
      watch(id);
    }, 1500);
  };

  const upload = async (file) => {
    if (!file) return;
    setError(''); setJob(null); setBusy(true);
    const form = new FormData();
    form.append('file', file);
    try {
      const res = await fetchWithAuth(`${AI_BASE_URL}/api/v1/memory/import`, { method: 'POST', body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || '올리지 못했어요');
      setJob({ state: 'queued' });
      watch(data.job_id);
    } catch (e) {
      setError(String(e.message || e)); setBusy(false);
    } finally {
      if (input.current) input.current.value = '';
    }
  };

  const forget = async (source) => {
    const name = source === 'chatgpt' ? 'ChatGPT' : 'Claude';
    if (!window.confirm(`가져온 ${name} 대화 조각을 지울까요? 이미 기억한 사실은 남아요.`)) return;
    const res = await fetchWithAuth(`${AI_BASE_URL}/api/v1/memory/import?source=${source}`, { method: 'DELETE' });
    setError(res.ok ? '' : '지우지 못했어요');
    if (res.ok) setJob({ state: 'forgot', source: name });
  };

  const s = job?.stats;
  const pct = job?.total ? Math.round((job.done / job.total) * 100) : 0;

  return (
    <div style={card}>
      <div style={{ fontSize: '15px', fontWeight: 700, color: '#111' }}>다른 AI 대화 가져오기</div>
      <div style={{ fontSize: '12px', color: '#888', marginTop: '6px', lineHeight: 1.7 }}>
        ChatGPT나 Claude에서 내보낸 파일을 올리면 Dati가 그 대화를 기억해요. 나중에 "그때 GPT랑 얘기한 거"를 물어도 찾아 줘요.<br />
        ChatGPT: 설정 → 데이터 제어 → 데이터 내보내기 · Claude: 설정 → 개인정보 → 데이터 내보내기 → 메일로 온 zip을 그대로 올리면 돼요.<br />
        내용은 Dativus 서버에만 저장돼요. 나에 대한 사실은 서버 안의 로컬 AI가 뽑아요.
      </div>

      <div style={{ display: 'flex', gap: '8px', marginTop: '16px', flexWrap: 'wrap', alignItems: 'center' }}>
        <input ref={input} type="file" accept=".zip,.json" style={{ display: 'none' }} onChange={(e) => upload(e.target.files?.[0])} />
        <button onClick={() => input.current?.click()} disabled={busy}
          style={{ ...btn, background: '#111', color: '#fff', border: 'none', opacity: busy ? 0.6 : 1 }}>
          {busy ? '가져오는 중…' : '내보내기 파일 올리기'}
        </button>
        <button onClick={() => forget('chatgpt')} disabled={busy} style={btn}>가져온 ChatGPT 대화 지우기</button>
        <button onClick={() => forget('claude')} disabled={busy} style={btn}>가져온 Claude 대화 지우기</button>
      </div>

      {job && STATE_TEXT[job.state] && (
        <div style={{ fontSize: '12px', color: '#555', marginTop: '12px' }}>
          {STATE_TEXT[job.state]}
          {job.phase === 'chunks' && job.total ? ` 대화 ${job.done}/${job.total} (${pct}%)` : ''}
          {job.phase === 'facts' ? ' 나에 대한 사실 정리 중' : ''}
        </div>
      )}
      {job?.state === 'done' && s && (
        <div style={{ fontSize: '12px', color: '#2e7d32', marginTop: '12px', lineHeight: 1.6 }}>
          {s.source === 'chatgpt' ? 'ChatGPT' : 'Claude'} 대화 {s.conversations}개 ({s.exchanges}턴)를 가져왔어요.
          {job.facts_later ? ' 나에 대한 사실은 오늘 밤 정리돼요.' : ` 새로 기억한 사실 ${s.facts}개.`}
        </div>
      )}
      {job?.state === 'forgot' && <div style={{ fontSize: '12px', color: '#555', marginTop: '12px' }}>가져온 {job.source} 대화를 지웠어요.</div>}
      {(error || job?.state === 'error') && (
        <div style={{ fontSize: '12px', color: '#e53935', marginTop: '12px' }}>{error || job.error}</div>
      )}
    </div>
  );
}
