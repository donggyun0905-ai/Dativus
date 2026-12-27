import { useState } from 'react';
import { DRILLS, optionsOf } from '../../utils/drills';

/** 무엇부터 할지 하나씩 고른다. 틀리면 까닭과 허비한 시간을 보여 주고 다시 고르게 한다 */
function Run({ d, onEnd, onNext }) {
  const [at, setAt] = useState(0), [tried, setTried] = useState([]), [waste, setWaste] = useState(0), [misses, setMisses] = useState(0), done = at >= d.steps.length;
  const pick = (o) => { if (!o.ok) { setTried([...tried, o.text]); setWaste(waste + o.cost); setMisses(misses + 1); return; } setTried([]); setAt(at + 1); if (at + 1 === d.steps.length) onEnd(d, `${misses}번 틀림, ${waste}분 허비`, misses === 0); };
  return (
    <>
      <h2>{d.title}</h2><p>{d.story}</p>
      <ol className="cl-done">{d.steps.slice(0, at).map(s => <li key={s.do}><b>{s.do}</b><p>{s.why}</p></li>)}</ol>
      {!done && <><h3>{at ? '그다음에는 무엇을 할까요' : '가장 먼저 무엇을 할까요'} ({at + 1}/{d.steps.length})</h3><ol className="quiz-options">{optionsOf(d, at).map((o, k) => { const bad = tried.includes(o.text); return <li key={o.text}><button disabled={bad} className={bad ? 'wrong' : ''} onClick={() => pick(o)}><i>{k + 1}</i><span>{o.text}{bad && <small>{o.why} ({o.cost}분 허비)</small>}</span></button></li>; })}</ol></>}
      {done && <div className={`gym-verdict ${misses ? 'no' : 'ok'}`} role="status"><b>{misses ? `해냈지만 ${waste}분을 허비했어요` : '한 번도 안 틀리고 해냈어요'}</b><p>{misses ? '차례를 다시 읽고 한 번 더 해 보세요. 몸에 익어야 밤에도 할 수 있어요.' : '진짜 사고 때 볼 수 있게, 이 차례를 우리 팀의 말로 적어 두세요.'}</p><button className={misses ? 'ed-main' : ''} onClick={onNext}>다시 해 보기</button></div>}
    </>
  );
}
export default function Drill({ tries, onKeep }) {
  const [id, setId] = useState(DRILLS[0].id), [turn, setTurn] = useState(0), ok = (x) => tries[`cloud:drill-${x.id}`]?.solved;
  return (
    <div className="bo-trick">
      <div className="mart-ask"><label>훈련 <select value={id} onChange={e => { setId(e.target.value); setTurn(turn + 1); }}>{DRILLS.map(d => <option key={d.id} value={d.id}>{ok(d) ? '✓ ' : ''}{d.title}</option>)}</select></label><span>{DRILLS.length}개 가운데 {DRILLS.filter(ok).length}개를 안 틀리고 해냄</span></div>
      <Run key={`${id}${turn}`} d={DRILLS.find(d => d.id === id)} onEnd={onKeep} onNext={() => setTurn(turn + 1)} />
    </div>
  );
}
