import { useState } from 'react';
import { sizeBig } from '../../utils/bigReview';

const ASK = [['perDay', '하루 몇 줄', 1, 1e12], ['bytes', '한 줄의 크기 (B)', 1, 1e6], ['days', '며칠 보관', 1, 7300], ['squeeze', '몇 배로 눌리나', 1, 100], ['scan', '질문이 보는 칸의 크기 (B)', 1, 1e5], ['batch', '한 번에 몇 줄 넣나', 1, 1e8], ['speed', '1초에 읽는 양 (GB)', 0.1, 1000]];
export default function Count() {
  const [v, setV] = useState({ perDay: '100000000', bytes: '100', days: '365', squeeze: '8', scan: '12', batch: '100000', speed: '2' }), nums = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, Number(x)])), wrong = ASK.filter(([k, , lo, hi]) => !(nums[k] >= lo && nums[k] <= hi)), out = wrong.length ? [] : sizeBig(nums);
  return (
    <>
      <p>숫자를 넣으면 디스크와 시간이 얼마나 드는지 셈해요. 식도 함께 보여 줘요.</p>
      <div className="st-ask">{ASK.map(([k, t]) => <label key={k}>{t}<input inputMode="decimal" value={v[k]} onChange={e => setV({ ...v, [k]: e.target.value.replace(/[^\d.]/g, '').slice(0, 13) })} /></label>)}</div>
      {wrong.length > 0 && <p role="alert" className="dq-no">{wrong.map(w => w[1]).join(', ')}: 알맞은 숫자를 넣어 주세요.</p>}
      <dl className="st-size">{out.map(o => <div key={o.name}><dt>{o.name}</dt><dd><b>{o.value}</b><small>{o.how}</small></dd></div>)}</dl>
    </>
  );
}
