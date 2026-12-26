import { useState } from 'react';
import { sizeUp } from '../../utils/streamReview';

const ASK = [['perDay', '하루 몇 건', 1, 1e11], ['peak', '몰릴 때는 평소의 몇 배', 1, 100], ['bytes', '한 건의 크기 (B)', 1, 1e7], ['days', '며칠 보관', 1, 3650], ['copies', '복사본', 1, 5], ['work', '한 건 처리하는 데 (밀리초)', 0.01, 60000], ['down', '멈췄다 켜 보면 (분)', 1, 10000]];
export default function Size() {
  const [v, setV] = useState({ perDay: '1000000', peak: '5', bytes: '500', days: '7', copies: '3', work: '20', down: '30' }), nums = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, Number(x)])), wrong = ASK.filter(([k, , lo, hi]) => !(nums[k] >= lo && nums[k] <= hi)), out = wrong.length ? [] : sizeUp(nums);
  return (
    <>
      <p>숫자를 넣으면 파티션과 디스크가 얼마나 필요한지 셈해요. 식도 함께 보여 줘요.</p>
      <div className="st-ask">{ASK.map(([k, t]) => <label key={k}>{t}<input inputMode="decimal" value={v[k]} onChange={e => setV({ ...v, [k]: e.target.value.replace(/[^\d.]/g, '').slice(0, 12) })} /></label>)}</div>
      {wrong.length > 0 && <p role="alert" className="dq-no">{wrong.map(w => w[1]).join(', ')}: 알맞은 숫자를 넣어 주세요.</p>}
      <dl className="st-size">{out.map(o => <div key={o.name}><dt>{o.name}</dt><dd><b>{o.value}</b><small>{o.how}</small></dd></div>)}</dl>
    </>
  );
}
