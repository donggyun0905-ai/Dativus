import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTraining } from '../hooks/useTraining';

const VOTE = {
  true: '좋아요를 누른 답이에요. 그대로 괜찮은지 봐 주세요.',
  false: '별로요를 누른 답이에요. 어떻게 답했으면 좋았을지 고쳐 주면 가장 도움이 돼요.',
};

/** 질문·답 한 쌍을 보고 고치는 칸. key로 자료마다 새로 만든다 */
function Editor({ item, onKeep, onDrop, onSkip, dropLabel, keepLabel }) {
  const [question, setQuestion] = useState(item.question);
  const [answer, setAnswer] = useState(item.answer);
  const [problem, setProblem] = useState(item.secrets?.length ? { problem: `${item.secrets.join(', ')}처럼 보이는 것이 있어요. 지우거나 바꿔 주세요.`, secrets: item.secrets } : null);
  const [busy, setBusy] = useState(false);
  const run = async (fn) => { setBusy(true); try { await fn(); } finally { setBusy(false); } };
  const keep = (confirmed) => run(async () => { const p = await onKeep({ ...item, question, answer }, confirmed); if (p) setProblem(p); });
  return (
    <div className="tr-card">
      {VOTE[item.vote] && <p className="tr-note">{VOTE[item.vote]}</p>}
      <label>질문<textarea rows={2} value={question} maxLength={2000} onChange={e => setQuestion(e.target.value)} /></label>
      <label>답<textarea rows={9} value={answer} maxLength={4000} onChange={e => setAnswer(e.target.value)} /></label>
      {problem && (
        <div className="tr-warn" role="alert">
          {problem.problem}
          {problem.secrets?.length > 0 && <button className="tr-link" disabled={busy} onClick={() => keep(true)}>비밀이 아니에요, 그대로 넣기</button>}
        </div>
      )}
      <div className="tr-actions">
        <button className="tr-main" disabled={busy} onClick={() => keep(false)}>{keepLabel || '좋은 답이에요, 넣기'}</button>
        {onDrop && <button disabled={busy} onClick={() => run(onDrop)}>{dropLabel || '빼기'}</button>}
        {onSkip && <button disabled={busy} onClick={onSkip}>나중에</button>}
      </div>
    </div>
  );
}

export default function TrainingPage() {
  const navigate = useNavigate();
  const t = useTraining();
  const [skipped, setSkipped] = useState([]);
  const [editing, setEditing] = useState(null);       // 넣은 것 고치기: id, 직접 쓰기: 'new'
  const kept = t.data?.kept || [];
  const goal = t.data?.goal || 200;
  const left = (t.data?.candidates || []).filter(c => !skipped.includes(c.id));
  const now = left[0];

  return (
    <div className="tr-page">
      <header>
        <h1>학습 자료 고르기</h1>
        <button onClick={() => navigate('/chat')}>채팅방으로</button>
      </header>
      <p className="tr-lead">
        좋은 답을 골라 두면, 나중에 Dati가 그 답처럼 말하도록 가르칠 수 있어요. 여기서 고른 것만 쓰여요.
        한 번 배운 것은 지우기 어려우니 <b>이름, 연락처, 회사 이야기</b>가 있으면 바꾸거나 빼 주세요.
      </p>

      {t.error && <p className="tr-warn" role="alert">{t.error} <button className="tr-link" onClick={t.load}>다시 불러오기</button></p>}
      {!t.data && !t.error && <p>불러오는 중…</p>}
      {t.data && (
        <>
          <div className="tr-progress">
            <span><b>{kept.length}개</b> 골랐어요 · 목표 {goal}개</span>
            <progress value={Math.min(kept.length, goal)} max={goal} aria-label="고른 자료" />
          </div>

          <section>
            <h2>이 답, 가르쳐도 될까요? {left.length > 0 && <small>남은 것 {left.length}개</small>}</h2>
            {now
              ? <Editor key={now.id} item={now} onKeep={t.keep} onDrop={() => t.drop(now.id)} onSkip={() => setSkipped(s => [...s, now.id])} />
              : (
                <div className="tr-card tr-empty">
                  {skipped.length > 0
                    ? <>지금 볼 것은 다 봤어요. <button className="tr-link" onClick={() => setSkipped([])}>나중에로 미룬 것 {skipped.length}개 보기</button></>
                    : '지금은 볼 답이 없어요. 개인 공간에서 이야기를 나누면 여기에 쌓여요. 할 일, 활동 기록, 비교표처럼 배울 것이 없는 답은 나오지 않아요.'}
                </div>
              )}
          </section>

          <section>
            <h2>고른 자료 <small>{kept.length}개</small></h2>
            <div className="tr-actions">
              <button onClick={() => setEditing(editing === 'new' ? null : 'new')}>직접 써서 넣기</button>
              <button disabled={!kept.length} onClick={t.download}>파일로 받기</button>
            </div>
            {editing === 'new' && (
              <Editor key="new" item={{ question: '', answer: '' }} keepLabel="넣기" onSkip={() => setEditing(null)}
                onKeep={async (i, c) => { const p = await t.keep(i, c); if (!p) setEditing(null); return p; }} />
            )}
            <ul className="tr-list">
              {kept.map(k => (
                <li key={k.id}>
                  {editing === k.id ? (
                    <Editor item={k} keepLabel="고친 대로 저장" dropLabel="자료에서 빼기" onSkip={() => setEditing(null)}
                      onKeep={async (i, c) => { const p = await t.keep(i, c); if (!p) setEditing(null); return p; }}
                      onDrop={async () => { if (await t.drop(k.id)) setEditing(null); }} />
                  ) : (
                    <button className="tr-row" onClick={() => setEditing(k.id)}><b>{k.question}</b><span>{k.answer}</span></button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}
