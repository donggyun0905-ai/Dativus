import { useState } from 'react';
import { SAMPLES, compareShapes } from '../../utils/streamShape';

const look = (a, b) => { try { return compareShapes(a, b); } catch (e) { return { error: e.message }; } };
/** 메시지 모양을 바꿔도 되나 */
export default function Shape() {
  const [a, setA] = useState(SAMPLES.old), [b, setB] = useState(SAMPLES.now), r = look(a, b);
  return (
    <>
      <p>보내는 메시지의 모양을 바꾸기 전에, 받는 쪽이 깨지지 않을지 견줘 보세요. 넣은 글은 서버로 보내지 않아요.</p>
      <div className="st-two"><label>지금 메시지<textarea value={a} spellCheck={false} maxLength={50000} rows={10} onChange={e => setA(e.target.value)} /></label><label>바꿀 메시지<textarea value={b} spellCheck={false} maxLength={50000} rows={10} onChange={e => setB(e.target.value)} /></label></div>
      {r.error ? <p role="alert" className="dq-no">{r.error}</p> : <>
        <div className={`gym-verdict ${r.safe ? 'ok' : 'no'}`} role="status"><b>{!r.items.length ? '모양이 같아요' : r.safe ? '바꿔도 괜찮아요' : '이대로 바꾸면 깨질 수 있어요'}</b>{r.first && <p>{r.first === '받는 쪽' ? '받는 쪽을 먼저 고쳐 배포하고, 그다음에 보내는 쪽을 바꾸세요.' : '보내는 쪽만 배포해도 돼요.'}</p>}</div>
        <ul className="st-shape">{r.items.map(i => <li key={i.what} className={i.level === '괜찮음' ? '' : 'bad'}><i>{i.level}</i><div><b>{i.what}</b><p>{i.why}</p>{i.how && <p>{i.how}</p>}</div></li>)}</ul>
        <p>토픽에는 옛 모양의 메시지가 보관 기간만큼 남아 있어요. 처음부터 다시 읽는 날에는 두 모양이 섞여서 와요.</p></>}
    </>
  );
}
