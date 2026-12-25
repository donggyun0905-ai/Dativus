import { useMemo, useRef, useState } from 'react';
import { askErd } from '../api/erdDocs';
import { EditError, applyActs, changedParts, lineDiff, toModel } from '../utils/ddlEdit';
import { readDdl } from '../utils/ddlRead';
import { placeTables, spotKey } from '../utils/erdPlace';

/** 말로 고치기: 부탁 → 할 일 → 미리 보기. 미리 보는 동안 원본은 그대로다 */
export function useErdSay({ sql, model, spots, notes, say }) {
  const [asking, setAsking] = useState(false);
  const [trial, setTrial] = useState(null);
  const turn = useRef(0);

  const ask = async (words, picked) => {
    const mine = ++turn.current;
    setAsking(true);
    say('');
    try {
      const got = await askErd(sql, words, picked);
      if (turn.current !== mine) return false;
      if (!got.acts.length) { say(got.note.replaceAll('`', ''), true); return false; }
      const out = applyActs(sql, got.acts);
      setTrial({ say: words, acts: got.acts.filter((_, i) => out.did[i]), doing: got.doing.filter((_, i) => out.did[i]), note: [got.note, out.note].filter(Boolean).join(' '), from: sql, sql: out.sql, diff: lineDiff(sql, out.sql) });
      return true;
    } catch (e) {
      if (turn.current === mine) say(e instanceof EditError ? e.message : e.status === 429 ? '잠깐만요, 너무 빨리 물었어요. 조금 뒤에 다시 해 주세요.' : '지금은 알아듣지 못했어요. 잠시 뒤 다시 해 주세요.', true);
      return false;
    } finally { if (turn.current === mine) setAsking(false); }
  };
  const drop = () => { turn.current++; setAsking(false); setTrial(null); };

  const live = trial && trial.from === sql ? trial : null;         // 그사이 원본이 바뀌었으면 옛 미리 보기는 버린다
  const view = useMemo(() => {
    if (!live) return null;
    const next = toModel(readDdl(live.sql));
    const moved = { ...Object.fromEntries(Object.entries(spots).map(([n, p]) => [spotKey(n), p])) };
    live.acts.forEach(a => { if (a.op === 'renameTable' && moved[spotKey(a.table)]) moved[spotKey(a.name)] = moved[spotKey(a.table)]; });
    return { model: next, spots: placeTables(next, moved, notes), fresh: changedParts(model, next), moved };
  }, [live, model, spots, notes]);
  return { asking, ask, drop, trial: live, view };
}
