import { useEffect, useState } from 'react';
import { reviewErd } from '../api/erdDocs';

/** 지적 하나를 알아보는 이름 ("넘어가기"를 기억할 때). 괄호 안의 개수·목록은 고칠 때마다 달라져서 뺀다 */
export const issueKey = (f) => `${f.table}.${f.column}:${f.what.replace(/\s*\(.*$/, '').replace(/\d+/g, '#')}`.toLowerCase();

/** 고치는 동안의 점검. 손을 멈추면 묻고, 늦게 온 옛 답은 버린다 */
export function useErdReview(sql, paused) {
  const [state, setState] = useState({ items: [], of: null, failed: false });
  useEffect(() => {
    if (paused || sql === undefined) return undefined;
    let stale = false;
    const timer = setTimeout(() => {
      reviewErd(sql).then(d => { if (!stale) setState({ items: d?.items || [], of: sql, failed: false }); }).catch(() => { if (!stale) setState(s => ({ ...s, failed: true })); });
    }, 500);
    return () => { stale = true; clearTimeout(timer); };
  }, [sql, paused]);
  return { items: state.items, checking: !paused && state.of !== sql && !state.failed, failed: state.failed };
}
