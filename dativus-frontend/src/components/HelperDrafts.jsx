import { examLine } from '../utils/helperDraft';

/** 커스텀 에이전트 칸 맨 위: 만드는 중 / 켤까요? / 못 만들었어요 */
export default function HelperDrafts({ helpers }) {
  if (!helpers.items.length) return null;
  return (
    <>
      {helpers.items.map(d => (
        <div key={d.id} className="helper-draft">
          {d.status === 'queued' && <p>🪶 <b>{d.job || '새'}</b> 도우미를 만들어 시험하는 중이에요. 1~3분 걸려요.</p>}
          {d.status === 'failed' && (
            <>
              <p>🪶 <b>{d.job}</b> 도우미는 시험에서 떨어져서 버렸어요. ({d.why})</p>
              <div className="helper-actions"><button className="next-step" disabled={!!helpers.busy} onClick={() => helpers.decide(d, false)}>알겠어요</button></div>
            </>
          )}
          {d.status === 'ready' && (
            <>
              <p>🪶 {d.asked ? '부탁한' : '비슷한 질문이 되풀이돼서'} <b>{d.name}</b>를 만들었어요. 켤까요?</p>
              <p className="helper-small">{d.style}</p>
              <p className="helper-small">{examLine(d.numbers)}</p>
              {d.sample && (
                <details>
                  <summary>답이 어떻게 달라지는지 보기</summary>
                  <dl>
                    <dt>질문</dt><dd>{d.sample.question}</dd>
                    <dt>지금 답</dt><dd>{d.sample.base}</dd>
                    <dt>도우미 답</dt><dd>{d.sample.helper}</dd>
                  </dl>
                </details>
              )}
              <div className="helper-actions">
                <button className="helper-on" disabled={!!helpers.busy} onClick={() => helpers.decide(d, true)}>{helpers.busy === d.id ? '켜는 중…' : '켜기'}</button>
                <button className="next-step" disabled={!!helpers.busy} onClick={() => helpers.decide(d, false)}>괜찮아요</button>
              </div>
            </>
          )}
        </div>
      ))}
      {helpers.error && <p role="alert" style={{ margin: 0, fontSize: '12px', color: '#b91c1c' }}>{helpers.error}</p>}
    </>
  );
}
