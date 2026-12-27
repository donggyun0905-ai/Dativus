import { QUERIES } from '../../utils/clickSim';
import { FOLDERS, FORMATS, SORTS } from '../../utils/lakeSim';

export function LakeSettings({ cfg, lock = [], onChange }) {
  const pick = (k, text, list) => <label className="st-set">{text} <select value={cfg[k]} disabled={lock.includes(k)} onChange={e => onChange({ [k]: k === 'group' ? Number(e.target.value) : e.target.value })}>{list.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>;
  return <section><h2>Parquet으로 담는 법</h2>{pick('by', '폴더', Object.entries(FOLDERS))}{pick('sort', '파일 안의 순서', Object.entries(SORTS))}{pick('group', '묶음 하나에', [[1000, '1,000줄'], [10000, '1만 줄'], [100000, '10만 줄'], [1000000, '100만 줄']])}</section>;
}
export function LakeView({ r, busy }) {
  return (
    <div className={busy ? 'bd-busy' : ''} aria-busy={busy}>
      <p>데이터베이스 없이 파일로 쌓아 두는 방법이에요. 같은 100만 줄이 파일 {r.files}개, 묶음 {r.groups.toLocaleString()}개가 됐어요. 묶음마다 적힌 최솟값과 최댓값만 보고 건너뛰어요. 진한 칸만 읽어요.</p>
      <ul className="bd-asks">{r.asks.map(a => { const q = QUERIES.find(x => x.id === a.id), part = a.rows / r.n; return (
        <li key={a.id}><header><b>{q.title}</b><small>{q.say}</small><span className={part > 0.5 ? 'bad' : part < 0.1 ? 'ok' : ''}>파일 {a.open}개를 열어 {a.read}묶음 ({part >= 0.995 ? '전부' : `${Math.max(0.1, part * 100).toFixed(part < 0.1 ? 1 : 0)}%`})</span></header>
          {r.groups <= 400 && <div className="bd-grains" role="img" aria-label={`${r.groups}묶음 가운데 ${a.read}묶음을 읽음`}>{a.hit.map((h, i) => <span key={i}>{h.map((x, k) => <i key={k} className={x ? 'on' : ''} />)}</span>)}</div>}</li>); })}</ul>
      <h3>같은 100만 줄, 파일 형식마다의 크기</h3>
      <div className="bd-sizes">{FORMATS.map(([t, mb]) => <div key={t}><span>{t}</span><div><i style={{ width: `${(100 * mb) / FORMATS[0][1]}%` }} /></div><b>{mb.toFixed(0)}MB</b></div>)}</div>
      <p className="bd-note">진짜로 저장해서 잰 크기예요. CSV와 JSON은 금액 하나만 봐도 전부 읽어야 하지만, Parquet은 그 칸만 읽어요. 여기서는 0.2MB도 안 돼요.</p>
      <h3 className="bd-gap">Iceberg는 무엇이 다른가요</h3><p>파일은 그대로 Parquet인데, “지금 어떤 파일들이 이 표인가”를 적은 목록이 더 있어요. 그래서 도중에 죽어도 반만 바뀐 표가 보이지 않고, 한 줄만 고칠 수 있고, 어제의 모습으로 되돌릴 수 있어요. 폴더만으로는 못 하는 일이에요. 쓰는 법은 “코드 받기”에 있어요.</p>
    </div>
  );
}
