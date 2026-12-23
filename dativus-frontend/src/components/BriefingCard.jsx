import { useEffect, useState } from 'react';
import { authFetch } from '../api/axiosInstance';
import { briefingDay } from '../utils/briefingDay';

const KEY = 'dati_briefing_day';
const seen = () => { try { return localStorage.getItem(KEY) === briefingDay(); } catch { return false; } };

/** 하루 첫 접속 때 한 번: 오늘 할 일, 어제 한 일. 닫으면 내일 다시 나온다. 보여 줄 것이 없으면 안 뜬다 */
export default function BriefingCard() {
  const [data, setData] = useState(null);
  useEffect(() => {
    if (seen()) return undefined;
    let alive = true;
    authFetch(`${import.meta.env.VITE_AI_BASE_URL || ''}/api/v1/assistant/briefing`)
      .then(r => (r.ok ? r.json() : null))
      .then(b => { if (alive && b?.sections?.length) setData(b); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);
  if (!data) return null;
  const close = () => { try { localStorage.setItem(KEY, briefingDay()); } catch { /* 저장소 못 씀 */ } setData(null); };
  return (
    <section className="briefing" aria-label="오늘 브리핑">
      <div className="briefing-head">
        <strong>🌅 {data.greeting}</strong>
        <button className="next-step" onClick={close}>확인했어요</button>
      </div>
      <div className="briefing-cols">
        {data.sections.map(s => (
          <div key={s.title}>
            <h4>{s.icon} {s.title}</h4>
            <ul>{s.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
          </div>
        ))}
      </div>
    </section>
  );
}
