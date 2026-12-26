import { useEffect, useState } from 'react';

/** 여러 단계를 연습장 DB에서 돌려 결과를 받는다. steps가 바뀌면 앞 결과는 버린다 */
export default function useRun(steps, ask, ready) {
  const [out, setOut] = useState(null);
  useEffect(() => { if (!ready || !steps) return undefined; let on = true; ask('many', { steps }).then(r => on && setOut({ steps, ...r })); return () => { on = false; }; }, [steps, ask, ready]);
  return out?.steps === steps ? out : null;
}
