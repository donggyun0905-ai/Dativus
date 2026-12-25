import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { createErd, getErd, listErds, removeErd } from '../api/erdDocs';
import './erdEditor.css';

const when = (at) => new Date(at * 1000).toLocaleString('ko-KR', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export default function ErdListPage() {
  const navigate = useNavigate();
  const [items, setItems] = useState(null), [error, setError] = useState(''), [asking, setAsking] = useState(''), [busy, setBusy] = useState(false);
  const load = useCallback(() => listErds().then(d => { setItems(d); setError(''); }).catch(() => setError('목록을 불러오지 못했어요.')), []);
  useEffect(() => { load(); }, [load]);
  const make = async () => { setBusy(true); try { navigate(`/erd/${(await createErd({ title: '새 ERD', sql: '', layout: {} })).id}`); } catch (e) { setError(e.message); setBusy(false); } };
  const copy = async (id) => { setBusy(true); try { const d = await getErd(id); await createErd({ title: `${d.title} 사본`.slice(-80), sql: d.sql, layout: d.layout, ignored: d.ignored, extra: d.extra }); setError(''); await load(); } catch (e) { setError(e.message); } setBusy(false); };
  const remove = async (id) => { try { await removeErd(id); } catch (e) { setError(e.message); } setAsking(''); load(); };
  return (
    <div className="ed-list">
      <header><h1>내 ERD</h1><button onClick={() => navigate('/chat')}>채팅방으로</button></header>
      <p>표를 그림으로 그리면 SQL이 함께 만들어져요. 가지고 있는 SQL을 붙여 넣어도 돼요.</p>
      <button className="ed-main" disabled={busy} onClick={make}>+ 새 ERD</button>
      {error && <p className="ed-bar bad" role="alert">{error} <button onClick={load}>다시 불러오기</button></p>}
      {!items && !error && <p>불러오는 중…</p>}
      {items?.length === 0 && <p>아직 없어요. 채팅에서 “쇼핑몰 ERD 그려줘”라고 한 뒤 <b>편집하기</b>를 눌러도 여기에 생겨요.</p>}
      <ul>{items?.map(d => (
        <li key={d.id}>
          <button className="ed-open" onClick={() => navigate(`/erd/${d.id}`)}><b>{d.title}</b><span>표 {d.tables}개 · {when(d.at)}</span></button>
          {asking === d.id ? <span className="ed-ask">지우면 되돌릴 수 없어요 <button className="ed-del" onClick={() => remove(d.id)}>지우기</button><button onClick={() => setAsking('')}>그만두기</button></span>
            : <><button disabled={busy} onClick={() => copy(d.id)} aria-label={`${d.title} 복제`}>복제</button><button onClick={() => setAsking(d.id)} aria-label={`${d.title} 지우기`}>지우기</button></>}
        </li>
      ))}</ul>
    </div>
  );
}
