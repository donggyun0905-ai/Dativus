import { useState } from 'react';
import { TRICKS, orderOfTrick } from '../../utils/boardQuiz';
import Chart from './Chart';

export default function Tricks({ tries, onKeep }) {
  const [id, setId] = useState(TRICKS[0].id), [got, setGot] = useState(null), t = TRICKS.find(x => x.id === id), done = got !== null, solved = (x) => tries[`board:${x.id}`]?.solved, next = TRICKS.find(x => x !== t && !solved(x)), go = (v) => { setId(v); setGot(null); };
  return (
    <div className="bo-trick">
      <div className="mart-ask"><label>문제 <select value={id} onChange={e => go(e.target.value)}>{TRICKS.map((x, i) => <option key={x.id} value={x.id}>{solved(x) ? '✓ ' : ''}{i + 1}. {x.title}</option>)}</select></label><span>{TRICKS.length}개 가운데 {TRICKS.filter(solved).length}개 맞힘</span></div>
      <h2>{t.title}</h2><p>{t.ask}</p><div className="bo-card"><Chart key={id} {...t.chart} /></div>
      <ol className="quiz-options">{orderOfTrick(t).map((i, k) => <li key={i}><button disabled={done} className={done && i === t.pick ? 'right' : i === got ? 'wrong' : ''} onClick={() => { setGot(i); onKeep(t, t.options[i], i === t.pick); }}><i>{k + 1}</i><span>{t.options[i]}</span></button></li>)}</ol>
      {done && <div className={`gym-verdict ${got === t.pick ? 'ok' : 'no'}`} role="status"><b>{got === t.pick ? '맞았어요' : '아쉬워요'}</b><p>{t.why}</p>{next && <button className="ed-main" onClick={() => go(next.id)}>다음 문제: {next.title}</button>}</div>}
    </div>
  );
}
