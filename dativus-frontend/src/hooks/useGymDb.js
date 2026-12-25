import { useCallback, useEffect, useRef, useState } from 'react';

const LIMIT = 8000, OPENING = { phase: 'opening', missed: [], loose: [] };

/** 연습장 데이터베이스. ddl이 null이면 가게, 글이면 내 ERD, undefined면 아직 안 연다 */
export default function useGymDb(ddl) {
  const live = useRef(null), [state, setState] = useState({}), [turn, setTurn] = useState(0);
  useEffect(() => {
    if (ddl === undefined) return undefined;
    let on = true;
    const tell = (phase, got = OPENING) => { if (on) setState({ ddl, turn, phase, missed: got.missed, loose: got.loose }); };
    const worker = new Worker(new URL('../utils/gymWorker.js', import.meta.url), { type: 'module' }), waiting = new Map();
    let n = 0;
    const call = (type, body) => new Promise((yes, no) => { const id = ++n; waiting.set(id, { yes, no }); worker.postMessage({ id, type, ...body }); });
    worker.onmessage = ({ data }) => { const w = waiting.get(data.id); waiting.delete(data.id); if (data.failed !== undefined) w?.no(new Error(data.failed)); else w?.yes(data.value); };
    worker.onerror = () => { tell('broken'); waiting.forEach(w => w.no(new Error('worker'))); };
    call('open', { ddl, today: new Date().toLocaleDateString('sv') }).then(r => tell('ready', r), () => tell('broken'));
    live.current = { call, drop: () => waiting.forEach(w => w.no(new Error('dropped'))) };
    return () => { on = false; worker.terminate(); live.current?.drop(); live.current = null; };
  }, [ddl, turn]);
  /** 답이 LIMIT 안에 오지 않으면 워커를 끄고 새로 연다 → {error} */
  const ask = useCallback(async (type, body) => {
    let clock;
    const late = new Promise(yes => { clock = setTimeout(() => yes('late'), LIMIT); });
    try {
      const got = await Promise.race([live.current.call(type, body), late]);
      if (got !== 'late') return got;
      setTurn(t => t + 1);
      return { error: { say: `${LIMIT / 1000}초가 지나도 끝나지 않아 멈췄어요. 표를 잇는 조건(ON)이 빠져 줄이 폭발하지 않았는지 보세요.`, raw: '', hint: '', line: 0 } };
    } catch { return { error: { say: '연습장이 멈췄어요. 다시 열고 있으니 잠시 뒤 돌려 주세요.', raw: '', hint: '', line: 0 } }; } finally { clearTimeout(clock); }
  }, []);
  const again = useCallback(() => setTurn(t => t + 1), []);
  const now = state.phase && state.ddl === ddl && state.turn === turn ? state : OPENING;      // 자료를 바꾼 순간 앞 자료의 상태를 쓰지 않는다
  return { phase: now.phase, missed: now.missed, loose: now.loose, ask, again };
}
