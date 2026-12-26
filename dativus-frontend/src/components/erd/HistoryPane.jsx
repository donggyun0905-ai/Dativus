import { useCallback, useEffect, useState } from 'react';
import { getVersion, keepVersion, listVersions } from '../../api/erdDocs';
import { lineDiff, tellChanges, toModel } from '../../utils/ddlEdit';
import { readDdl } from '../../utils/ddlRead';

const when = (at) => new Date(at * 1000).toLocaleString('ko-KR', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** 변경 기록: 옛 모습을 고르면 그때부터 지금까지 달라진 것을 보여 주고, 되돌릴 수 있다 */
export default function HistoryPane({ id, sql, status, onRestore }) {
  const [items, setItems] = useState(null), [open, setOpen] = useState(null), [label, setLabel] = useState(''), [said, setSaid] = useState('');
  const load = useCallback(() => listVersions(id).then(l => { setItems(l); setSaid(''); }).catch(e => setSaid(e.message)), [id]);
  useEffect(() => { if (status === 'saved') load(); }, [load, status]);
  const look = async (v) => { if (open?.id === v.id) { setOpen(null); return; } try { setOpen(await getVersion(id, v.id)); } catch (e) { setSaid(e.message); } };
  const keep = async (ev) => { ev.preventDefault(); if (!label.trim()) return; try { await keepVersion(id, label.trim()); setLabel(''); load(); } catch (e) { setSaid(e.message); } };
  const told = open ? tellChanges(toModel(readDdl(open.sql)), toModel(readDdl(sql))) : [], diff = open && told.length === 0 && open.sql !== sql ? lineDiff(open.sql, sql) : [];
  return (
    <div className="ed-side ed-past">
      <form onSubmit={keep}><label>지금 모습 남기기<input value={label} maxLength={60} placeholder="예: 결제 넣기 전" onChange={e => setLabel(e.target.value)} /></label><button type="submit" disabled={!label.trim() || status !== 'saved'}>남기기</button></form>
      {said && <p role="alert">{said}</p>}
      {items?.length === 0 && <p className="ed-hint">아직 기록이 없어요. 고치는 동안 10분에 하나씩 저절로 남아요.</p>}
      <ul>{items?.map(v => (
        <li key={v.id}>
          <button type="button" aria-expanded={open?.id === v.id} onClick={() => look(v)}><b>{v.label || when(v.at)}</b><small>{v.label ? `${when(v.at)} · ` : ''}표 {v.tables}개</small></button>
          {open?.id === v.id && <div>
            <p><b>이때부터 지금까지 달라진 것</b></p>
            {open.sql === sql ? <p>지금과 같아요.</p> : told.length > 0 ? <ul>{told.slice(0, 30).map(t => <li key={t}>{t}</li>)}{told.length > 30 && <li>그 밖에 {told.length - 30}가지</li>}</ul> : <pre className="ed-diff">{diff.slice(0, 40).map((d, i) => <div key={i} className={d.sign === '+' ? 'plus' : d.sign === '-' ? 'minus' : ''}>{d.sign} {d.text}</div>)}</pre>}
            {open.sql !== sql && <button type="button" className="ed-main" onClick={() => { onRestore(open); setOpen(null); }}>이때로 되돌리기</button>}
          </div>}
        </li>
      ))}</ul>
    </div>
  );
}
