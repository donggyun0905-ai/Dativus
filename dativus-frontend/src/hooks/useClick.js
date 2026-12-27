import { useEffect, useRef, useState } from 'react';

/** 저장 순서를 바꾸면 100만 줄을 다시 정렬해 센다 (워커). off면 켜지 않는다 → {r, busy, failed} */
export default function useClick(cfg, off, kind = 'click') {
  const live = useRef(null), [out, setOut] = useState(null), text = JSON.stringify([kind, cfg]);
  useEffect(() => () => { live.current?.terminate(); live.current = null; }, []);
  useEffect(() => {
    if (off) return undefined;
    live.current ||= new Worker(new URL('../utils/bigWorker.js', import.meta.url), { type: 'module' });
    let on = true; const w = live.current, hear = ({ data }) => { if (on && data.id === text) setOut({ text, kind: JSON.parse(text)[0], r: data.value, failed: data.failed }); }, broke = () => on && setOut({ text, failed: '계산하는 곳을 열지 못했어요' });
    w.addEventListener('message', hear); w.addEventListener('error', broke); const [k, c] = JSON.parse(text); w.postMessage({ id: text, kind: k, cfg: c });
    return () => { on = false; w.removeEventListener('message', hear); w.removeEventListener('error', broke); };
  }, [text, off]);
  return { r: out?.kind === kind ? out.r : undefined, busy: !off && out?.text !== text, failed: out?.text === text ? out.failed : '' };
}
