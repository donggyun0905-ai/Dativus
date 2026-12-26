import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import FlowMap from '../components/pipe/FlowMap';
import { createPipe, getPipe, listPipes, pipeFlow, removePipe, savePipe } from '../api/pipeDocs';
import { blank, sample } from '../utils/pipe';
import './erdEditor.css';

const when = (at) => new Date(at * 1000).toLocaleString('ko-KR', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const today = () => new Date().toLocaleDateString('sv');

export default function PipeListPage() {
  const navigate = useNavigate();
  const [items, setItems] = useState(null), [error, setError] = useState(''), [asking, setAsking] = useState(''), [busy, setBusy] = useState(false), [chain, setChain] = useState([]);
  const load = useCallback(() => Promise.all([listPipes(), pipeFlow().catch(() => [])]).then(([d, f]) => { setItems(d); setChain(f); setError(''); }).catch(() => setError('목록을 불러오지 못했어요.')), []);
  useEffect(() => { load(); }, [load]);
  const make = async (title, doc) => { setBusy(true); try { navigate(`/pipes/${(await createPipe({ title, doc })).id}`); } catch (e) { setError(e.message); setBusy(false); } };
  const copy = async (id) => { setBusy(true); try { const d = await getPipe(id); await createPipe({ title: `${d.title} 사본`.slice(-80), doc: d.doc }); setError(''); await load(); } catch (e) { setError(e.message); } setBusy(false); };
  const remove = async (id) => { try { await removePipe(id); } catch (e) { setError(e.message); } setAsking(''); load(); };
  const fix = async (i) => { setBusy(true); try { const d = await getPipe(i.fix.id); await savePipe(d.id, { title: d.title, doc: { ...d.doc, schedule: i.fix.schedule }, version: d.version }); await load(); } catch (e) { setError(e.message); } setBusy(false); };
  return (
    <div className="ed-list">
      <header><h1>내 파이프라인</h1><button onClick={() => navigate('/chat')}>채팅방으로</button></header>
      <p>데이터를 가져와 다듬고 저장하는 일을 상자로 이어 그리면, 파이썬과 Airflow 코드가 만들어져요.</p>
      <button className="ed-main" disabled={busy} onClick={() => make('새 파이프라인', blank(today()))}>+ 새 파이프라인</button> <button disabled={busy} onClick={() => make('날짜별 매출', sample(today()))}>예시로 시작하기</button>
      {error && <p className="ed-bar bad" role="alert">{error} <button onClick={load}>다시 불러오기</button></p>}
      {!items && !error && <p>불러오는 중…</p>}
      {items?.length === 0 && <p>아직 없어요. 처음이라면 <b>예시로 시작하기</b>를 눌러 보세요.</p>}
      <ul>{items?.map(d => (
        <li key={d.id}>
          <button className="ed-open" onClick={() => navigate(`/pipes/${d.id}`)}><b>{d.title}</b><span>상자 {d.steps}개 · {when(d.at)}</span></button>
          {asking === d.id ? <span className="ed-ask">지우면 되돌릴 수 없어요 <button className="ed-del" onClick={() => remove(d.id)}>지우기</button><button onClick={() => setAsking('')}>그만두기</button></span>
            : <><button disabled={busy} onClick={() => copy(d.id)} aria-label={`${d.title} 복제`}>복제</button><button onClick={() => setAsking(d.id)} aria-label={`${d.title} 지우기`}>지우기</button></>}
        </li>
      ))}</ul>
      {items?.length > 1 && <FlowMap items={chain} busy={busy} onOpen={id => navigate(`/pipes/${id}`)} onFix={fix} />}
    </div>
  );
}
