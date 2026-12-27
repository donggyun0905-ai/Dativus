import { useCallback, useEffect, useState } from 'react';
import { getBoard, listBoards } from '../api/boardDocs';
import { getPlan } from '../api/dqPlan';
import { getErd } from '../api/erdDocs';
import { getPipe, pipeFlow } from '../api/pipeDocs';
import { DDL } from '../utils/gymData';
import { cannot } from '../utils/gymErd';
import { NEW_BOARD } from '../utils/board';
import { touches } from '../utils/link';

/** ERD 하나와 거기서 나온 것들. 하나라도 못 읽으면 던진다: 빠진 채로 “깨지는 곳 없음”이라고 말하면 안 된다 */
export async function readWorld(id) {
  const erd = id ? await getErd(id) : { id: '', title: '연습용 가게', sql: DDL }, stop = cannot(erd.sql); if (stop) return { id, title: erd.title, erd, stop };
  const [flow, list, plan] = await Promise.all([pipeFlow(), listBoards(), getPlan(id || 'shop')]);
  const [pipes, boards] = await Promise.all([Promise.all(flow.filter(x => touches(erd.sql, x)).map(x => getPipe(x.id))), Promise.all(list.filter(b => b.source === (id || 'shop')).map(b => getBoard(b.id)))]);
  return { id, title: erd.title, erd, stop: '', sql: erd.sql, plan: plan ? { at: '06:30', after: '', ...plan, tables: Object.fromEntries(Object.entries(plan.tables || {}).map(([k, v]) => [k, { date: '', on: {}, stop: {}, band: {}, own: [], ...v }])) } : null, pipes, boards: boards.map(b => ({ ...b, doc: { ...NEW_BOARD, ...b.doc } })) };
}
export function useWorld(id) {
  const [got, setGot] = useState(null), [turn, setTurn] = useState(0);
  useEffect(() => { let on = true; readWorld(id).then(w => on && setGot({ key: `${id}|${turn}`, id, world: w }), e => on && setGot({ key: `${id}|${turn}`, id, failed: e.message })); return () => { on = false; }; }, [id, turn]);
  return { ...(got?.id === id ? got : {}), again: useCallback(() => setTurn(n => n + 1), []) };
}
