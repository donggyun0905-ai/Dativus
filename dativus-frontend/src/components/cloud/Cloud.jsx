import { PRICE } from '../../utils/cloudPlan';

const DB = Object.keys(PRICE.db), won = (v) => `$${v < 10 ? v.toFixed(2) : Math.round(v).toLocaleString()}`;
export function CloudSettings({ cfg, lock = [], onChange }) {
  const pick = (k, text, l) => <label className="st-set">{text} <select value={cfg[k]} disabled={lock.includes(k)} onChange={e => onChange({ [k]: typeof cfg[k] === 'number' ? Number(e.target.value) : e.target.value })}>{l.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>, tick = (k, text) => <label className="st-check"><input type="checkbox" checked={cfg[k]} disabled={lock.includes(k)} onChange={e => onChange({ [k]: e.target.checked })} /> {text}</label>;
  return (
    <>
      <section><h2>DB (PostgreSQL)</h2>{pick('dbClass', '크기', DB.map((d, i) => [d, ['가장 작은 것 (1GB)', '작은 것 (4GB)', '보통 (8GB)'][i]]))}{pick('dbGb', '디스크', [20, 50, 100, 500].map(n => [n, `${n}GB`]))}{pick('backup', '백업', [[0, '안 함'], [1, '1일'], [7, '7일'], [14, '14일']])}{tick('multi', '두 곳에 두기 (Multi-AZ)')}{tick('encrypted', '디스크 암호화')}{tick('publicDb', '인터넷에서 바로 접속')}</section>
      <section><h2>원본 버킷 (S3)</h2>{tick('versioning', '덮어쓴 옛 버전 보관')}{tick('publicLake', '공개할 수 있게 두기')}</section>
      <section><h2>날마다 도는 작업</h2>{pick('runs', '하루에', [1, 4, 24].map(n => [n, `${n}번`]))}{pick('minutes', '한 번에', [5, 20, 60].map(n => [n, `${n}분`]))}{pick('cpu', 'CPU', [0.5, 1, 2].map(n => [n, `${n}개`]))}{pick('mem', '메모리', [2, 4, 8].concat(cfg.mem === 1 ? [1] : []).sort((a, b) => a - b).map(n => [n, `${n}GB`]))}{tick('nat', 'NAT 게이트웨이 두기')}</section>
      <section><h2>지키는 것</h2>{tick('protect', '실수로 지우기 막기')}{pick('secrets', '비밀번호', [['managed', 'AWS가 만들고 보관'], ['code', '코드에 적기']])}{pick('state', 'Terraform 장부', [['s3', '함께 쓰는 곳에, 잠금'], ['local', '내 컴퓨터에만']])}</section>
    </>
  );
}
const USE = [['lakeGb', 'S3에 쌓인 양 (GB)'], ['logGb', '한 달 기록 (GB)'], ['natGb', 'NAT를 지난 양 (GB)'], ['outGb', '밖으로 보낸 양 (GB)'], ['scanTb', 'Athena가 읽은 양 (TB)']];
export function CloudView({ r, use, onUse }) {
  const top = r.rows[0]?.usd || 1;
  return (
    <>
      <p>S3에 원본을 쌓고, 날마다 작업이 돌아 PostgreSQL에 넣는 작은 데이터 플랫폼이에요. 이대로 두면 한 달에 이만큼 나가요.</p>
      <div className="st-sums"><div><span>한 달 비용</span><b>{won(r.total)}</b></div><div><span>한 해</span><b>{won(r.total * 12)}</b></div></div>
      <div className="cl-cost">{r.rows.map(x => <div key={x.name}><span>{x.name}</span><div><i style={{ width: `${Math.max(0.5, (100 * x.usd) / top)}%` }} /></div><b>{won(x.usd)}</b><small>{x.how}</small></div>)}</div>
      <h3 className="bd-gap">쓰는 만큼 나가는 것</h3>
      <div className="st-ask">{USE.map(([k, t]) => <label key={k}>{t}<input inputMode="decimal" value={use[k]} onChange={e => onUse({ ...use, [k]: e.target.value.replace(/[^\d.]/g, '').slice(0, 9) })} /></label>)}</div>
      <label className="st-check"><input type="checkbox" checked={use.airflow} onChange={e => onUse({ ...use, airflow: e.target.checked })} /> 관리형 Airflow(MWAA)도 쓴다면</label>
      <p className="bd-note">AWS가 공개한 서울 리전 가격으로 셈했어요 ({PRICE.at} 기준). 세금, 무료 사용량, 할인, 백업이 디스크보다 커진 만큼은 넣지 않았어요. 정하기 전에 AWS 계산기로 한 번 더 보세요.</p>
    </>
  );
}
