import { useState } from 'react';
import { ACTS, ENGINES, realDay, runMerge } from '../../utils/mergeSim';

const won = (n) => `${n.toLocaleString()}원`, INSERTS = [['1만 줄씩 (또는 더 많이)', '1초쯤'], ['1,000줄씩', '5초'], ['100줄씩', '50초'], ['10줄씩', '8분'], ['1줄씩', '92분']];
export function MergeSettings({ cfg, lock = [], onChange }) {
  const pick = (k, text, list) => <label className="st-set">{text} <select value={String(cfg[k])} disabled={lock.includes(k) || (k === 'version' && cfg.engine !== 'replacing')} onChange={e => onChange({ [k]: k === 'version' ? e.target.value === 'true' : e.target.value })}>{list.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>;
  return <section><h2>주문 표를 만드는 법</h2>{pick('engine', '엔진', Object.entries(ENGINES))}{pick('version', '버전', [['true', '바뀐 때 (changed)'], ['false', '없음']])}{pick('key', '정렬 키', [['id', '주문 번호'], ['both', '주문 번호, 상태']])}{pick('by', '폴더', [['made', '만든 달마다'], ['status', '상태마다'], ['', '나누지 않음']])}</section>;
}
export function MergeView({ cfg, fixed }) {
  const [acts, setActs] = useState(['load', 'cancel', 'again']), now = fixed || acts, r = runMerge(cfg, now), good = (x) => x.n === r.truth.n && x.sum === r.truth.sum, days = now.filter(a => a === 'load').length;
  const rows = [['그냥 세면', r.plain, 'SELECT count(), sum(amount) FROM orders'], ...(cfg.engine === 'plain' ? [] : [['FINAL을 붙이면', r.final, 'SELECT … FROM orders FINAL']]), ...(cfg.engine === 'summing' ? [] : [['가장 새것을 골라 세면', r.best, 'SELECT … argMax(amount, changed) … GROUP BY id']])];
  return (
    <>
      <p>ClickHouse는 넣을 때마다 <b>조각</b>을 하나 만들고, 나중에 저 혼자 합쳐요. 겹친 줄은 <b>합쳐질 때에만</b> 하나가 돼요. 언제 합쳐질지는 정해져 있지 않아요.</p>
      {!fixed && <div className="dq-row bd-acts">{Object.entries(ACTS).map(([k, t]) => <button key={k} disabled={(k !== 'load' && !days) || (k === 'load' && days >= 5) || acts.length >= 14} onClick={() => setActs([...acts, k])}>{t}</button>)}<button disabled={!acts.length} onClick={() => setActs(acts.slice(0, -1))}>하나 되돌리기</button><button disabled={!acts.length} onClick={() => setActs([])}>비우기</button></div>}
      <ol className="bd-did">{now.map((a, i) => <li key={i}>{ACTS[a]}</li>)}</ol>
      <div className="gym-table"><table><thead><tr><th>묻는 법</th><th>주문 수</th><th>매출</th><th /></tr></thead><tbody><tr><td><b>진짜</b></td><td className="num">{r.truth.n}</td><td className="num">{won(r.truth.sum)}</td><td /></tr>{rows.map(([t, x, sql]) => <tr key={t} className={good(x) ? '' : 'st-off'}><td title={sql}>{t}</td><td className="num">{x.n}</td><td className="num">{won(x.sum)}</td><td>{good(x) ? '✓ 맞음' : '! 틀림'}</td></tr>)}</tbody></table></div>
      {r.unsure && <p className="dq-no">버전도 없고 폴더도 달라서, FINAL이 어느 줄을 남길지 정해져 있지 않아요. 지금 맞게 나와도 믿을 수 없어요.</p>}
      <h3 className="bd-gap">지금 있는 조각 {r.parts.length}개</h3>
      <div className="bd-parts">{r.parts.map((p, i) => <section key={i}><header>{p.from}{p.part && <small>{p.part}</small>}</header><table><tbody>{p.rows.map((x, k) => <tr key={k}><td>#{x.id}</td><td className={x.status === 'paid' ? '' : 'cancel'}>{x.status === 'paid' ? '결제' : '취소'}</td><td className="num">{x.amount.toLocaleString()}</td><td className="num"><small>{realDay(x.made).slice(5).replace('-', '/')}</small></td></tr>)}</tbody></table></section>)}</div>
      <h3 className="bd-gap">한 번에 많이 넣으세요</h3><p>100만 줄을 나눠 넣는 데 걸린 시간이에요. 진짜 ClickHouse 25.8에서 앞부분을 넣어 보고 100만 줄로 늘려 셈했어요.</p>
      <div className="gym-table"><table><tbody>{INSERTS.map(([a, b]) => <tr key={a}><td>{a}</td><td className="num">{b}</td></tr>)}</tbody></table></div>
      <p className="bd-note">Kafka에서 받는다면 모아서 넣고, 앱에서 바로 넣는다면 <code>async_insert = 1</code>로 ClickHouse가 대신 모으게 하세요.</p>
    </>
  );
}
