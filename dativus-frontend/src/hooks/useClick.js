import { useEffect, useRef, useState } from 'react';

/** 저장 순서를 바꾸면 100만 줄을 다시 정렬해 센다 (워커). off면 켜지 않는다 → {r, busy, failed} */
export default function useClick(cfg, off) {
  const live = useRef(null), [out, setOut] = useState(null), text = JSON.stringify(cfg);
  useEffect(() => () => { live.current?.terminate(); live.current = null; }, []);
  useEffect(() => {
    if (off) return undefined;
    live.current ||= new Worker(new URL('../utils/bigWorker.js', import.meta.url), { type: 'module' });
    let on = true; const w = live.current, hear = ({ data }) => { if (on && data.id === text) setOut({ text, r: data.value, failed: data.failed }); }, broke = () => on && setOut({ text, failed: '계산하는 곳을 열지 못했어요' });
    w.addEventListener('message', hear); w.addEventListener('error', broke); w.postMessage({ id: text, cfg: JSON.parse(text) });
    return () => { on = false; w.removeEventListener('message', hear); w.removeEventListener('error', broke); };
  }, [text, off]);
  return { r: out?.r, busy: !off && out?.text !== text, failed: out?.text === text ? out.failed : '' };
}
