import { useEffect, useState } from 'react';
import { getErd, listErds } from '../../api/erdDocs';
import { dialectOf, readDdl } from '../../utils/ddlRead';
import { AGGS, KINDS, OPS, SAVES, SAVE_WHY, TESTS, TYPES, UNITS, kindOf } from '../../utils/pipe';

const when = (c) => c.kind === 'date' || c.kind === 'time', num = (c) => c.kind === 'int' || c.kind === 'num';

/** 칸 고르기. 없어진 칸을 가리키고 있으면 그것도 보여 준다 */
function Pick({ value, cols, onChange, none, label }) {
  return (
    <select value={value || ''} aria-label={label} onChange={e => onChange(e.target.value)}>
      <option value="">{none || '칸 고르기'}</option>
      {value && !cols.some(c => c.name === value) && <option value={value}>{value} (없는 칸)</option>}
      {cols.map(c => <option key={c.name} value={c.name}>{c.name}</option>)}
    </select>
  );
}
const Choose = ({ value, of, onChange, label }) => <select value={value} aria-label={label} onChange={e => onChange(e.target.value)}>{Object.entries(of).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>;

/** 여러 개 고르기 */
function Several({ value, cols, onChange, label }) {
  const all = [...cols.map(c => c.name), ...value.filter(v => !cols.some(c => c.name === v))];
  return <div className="pp-chips" role="group" aria-label={label}>{all.map(n => <button key={n} type="button" aria-pressed={value.includes(n)} onClick={() => onChange(value.includes(n) ? value.filter(v => v !== n) : [...value, n])}>{n}</button>)}</div>;
}

function Value({ kind, value, onChange, many }) {
  if (kind === 'bool' && !many) return <Choose value={value || ''} of={{ '': '고르기', true: '예', false: '아니요' }} label="값" onChange={onChange} />;
  return <input value={value ?? ''} aria-label="값" placeholder={many ? '값1, 값2' : { int: '예: 10', num: '예: 9.9', date: '2026-12-25', time: '2026-12-25 09:00' }[kind] || '값'} onChange={e => onChange(e.target.value)} />;
}

/** 줄 목록: 더하고, 고치고, 빼기 */
function Rows({ items, onChange, fresh, add, children }) {
  const set = (i, change) => onChange(items.map((x, k) => (k === i ? { ...x, ...change } : x)));
  return (
    <>
      <ul className="pp-rows">{items.map((x, i) => <li key={i}><div>{children(x, c => set(i, c))}</div><button type="button" aria-label="빼기" onClick={() => onChange(items.filter((_, k) => k !== i))}>×</button></li>)}</ul>
      <button type="button" onClick={() => onChange([...items, fresh()])}>{add}</button>
    </>
  );
}

/** 저장해 둔 ERD에서 표를 골라 칸까지 가져온다. 따옴표 없이 만든 이름은 PostgreSQL이 소문자로 바꾸므로 여기서도 그렇게 */
function FromErd({ onTake }) {
  const [erds, setErds] = useState(null), [tables, setTables] = useState(null), [why, setWhy] = useState('');
  const open = () => listErds().then(setErds).catch(() => setWhy('ERD 목록을 불러오지 못했어요.'));
  const pick = (id) => { setTables(null); if (id) getErd(id).then(d => { const my = dialectOf(d.sql) === 'mysql', real = (tok, name) => (my || /^["`[]/.test(tok.text) ? name : name.toLowerCase()); setTables(readDdl(d.sql).tables.map(t => ({ name: real(t.tok, t.name), columns: t.columns.map(({ col: c }) => ({ name: real(c.tok, c.name), kind: kindOf(d.sql.slice(c.typeS, c.typeE)) })) }))); }).catch(() => setWhy('그 ERD를 불러오지 못했어요.')); };
  const take = (name) => { const t = tables.find(x => x.name === name); if (t) onTake(t.name, t.columns); };
  if (why) return <p className="ed-hint" role="status">{why}</p>;
  if (!erds) return <button type="button" onClick={open}>내 ERD에서 가져오기</button>;
  if (!erds.length) return <p className="ed-hint">저장해 둔 ERD가 없어요. 아래에 직접 적어 주세요.</p>;
  return (
    <div className="pp-erd">
      <select aria-label="ERD" defaultValue="" onChange={e => pick(e.target.value)}><option value="">ERD 고르기</option>{erds.map(d => <option key={d.id} value={d.id}>{d.title}</option>)}</select>
      {tables && <select aria-label="ERD의 표" defaultValue="" onChange={e => take(e.target.value)}><option value="">{tables.length ? '표 고르기' : '표가 없어요'}</option>{tables.map(t => <option key={t.name}>{t.name}</option>)}</select>}
    </div>
  );
}

const Columns = ({ conf, set, inside }) => (
  <>
    <h3>읽을 칸</h3>
    <Rows items={conf.columns} add="+ 칸" fresh={() => ({ name: '', kind: 'text' })} onChange={columns => set({ columns, ...(conf.day && !columns.some(c => c.name === conf.day) ? { day: '' } : {}) })}>
      {(c, on) => <><input value={c.name} aria-label="칸 이름" placeholder="칸 이름" onChange={e => on({ name: e.target.value })} /><Choose value={c.kind} of={TYPES} label="종류" onChange={kind => on({ kind })} />{inside && <input value={c.from || ''} aria-label="자료 속 이름" placeholder={`자료 속 이름 (다르면. 예: main.temp)`} onChange={e => on({ from: e.target.value.trim() })} />}</>}
    </Rows>
    <h3>얼마나 읽을까</h3>
    <Pick value={conf.day} cols={conf.columns.filter(when)} label="하루치를 고를 날짜 칸" none="매번 전부" onChange={day => set({ day })} />
    <p className="ed-hint">{conf.day ? `${conf.day}가 처리하는 날인 줄만 읽어요.` : '날짜 칸을 고르면 하루치만 읽어요. 줄이 계속 쌓이는 표라면 고르는 것이 좋아요.'}</p>
  </>
);

/** 상자마다의 설정 칸 */
function Conf({ node, conf, set, input, out }) {
  const cols = input.in || [], first = (f) => cols.find(f)?.name || '', kind = (n) => cols.find(c => c.name === n)?.kind;
  switch (node.kind) {
    case 'table': return (<><label className="ed-title">표 이름<input value={conf.table} placeholder="orders" onChange={e => set({ table: e.target.value.trim() })} /></label><FromErd onTake={(table, columns) => set({ table, columns, day: '' })} /><Columns conf={conf} set={set} /></>);
    case 'csv': return (<><label className="ed-title">파일 자리<input value={conf.path} placeholder="data/orders.csv" onChange={e => set({ path: e.target.value })} /></label><p className="ed-hint">첫 줄에 칸 이름이 있는 파일이어야 해요.</p><Columns conf={conf} set={set} /></>);
    case 'api': return (<><label className="ed-title">주소<input value={conf.url} spellCheck="false" placeholder="https://api.example.com/orders?date={day}" onChange={e => set({ url: e.target.value.trim() })} /></label>
      <p className="ed-hint"><code>{'{day}'}</code>는 2026-12-24, <code>{'{day8}'}</code>은 20261224, <code>{'{page}'}</code>는 1쪽부터 차례로 바뀌어요.</p>
      <h3>목록이 든 자리</h3><input value={conf.path} spellCheck="false" aria-label="목록이 든 자리" placeholder="맨 바깥이면 비워 두기. 예: response.body.items" onChange={e => set({ path: e.target.value.trim() })} />
      <h3>열쇠(인증키)</h3><Choose value={conf.auth || 'none'} of={{ none: '필요 없음', query: '주소 뒤에 붙이기', header: '머리글(header)로 보내기' }} label="열쇠" onChange={auth => set({ auth, authName: auth === 'header' ? 'Authorization' : auth === 'query' ? conf.authName || 'serviceKey' : '' })} />
      {conf.auth && conf.auth !== 'none' && <><input className="pp-gap" value={conf.authName} aria-label="열쇠의 이름" placeholder="serviceKey" onChange={e => set({ authName: e.target.value.trim() })} /><p className="ed-hint">열쇠 값은 여기에 적지 않아요. 돌리는 컴퓨터의 환경 변수 <code>API_KEY</code>에 넣어 주세요.</p></>}
      <Columns conf={conf} set={set} inside /></>);
    case 'filter': return (<><h3>모두 맞는 줄만 남기기</h3><Rows items={conf.rules} add="+ 조건" fresh={() => ({ col: cols[0]?.name || '', op: '=', value: '' })} onChange={rules => set({ rules })}>
      {(r, on) => <><Pick value={r.col} cols={cols} label="칸" onChange={col => on({ col, value: '' })} /><Choose value={r.op} of={kind(r.col) === 'bool' ? { '=': OPS['='], '!=': OPS['!='], null: OPS.null, notnull: OPS.notnull } : OPS} label="조건" onChange={op => on({ op })} />{!['null', 'notnull'].includes(r.op) && <Value kind={kind(r.col)} value={r.value} many={r.op === 'in'} onChange={value => on({ value })} />}</>}
    </Rows></>);
    case 'derive': return (<><h3>새로 만들 칸</h3><Rows items={conf.items} add="+ 칸" fresh={() => (cols.some(when) ? { as: '', op: 'day', a: first(when), b: '' } : { as: '', op: '*', a: first(num), b: '' })} onChange={items => set({ items })}>
      {(d, on) => { const day = d.op in UNITS, list = [...cols, ...(out || []).filter(c => c.name !== d.as && !cols.some(x => x.name === c.name))]; return <><input value={d.as} aria-label="새 칸 이름" placeholder="새 칸 이름" onChange={e => on({ as: e.target.value })} /><Pick value={d.a} cols={list.filter(day ? when : num)} label="쓸 칸" onChange={a => on({ a })} /><Choose value={d.op} of={{ ...Object.fromEntries(Object.entries(UNITS).map(([k, l]) => [k, `날짜에서 ${l}`])), '+': '더하기', '-': '빼기', '*': '곱하기', '/': '나누기' }} label="만드는 방법" onChange={op => on({ op, ...((op in UNITS) !== day ? { a: '', b: '' } : {}) })} />{!day && <><input value={d.b ?? ''} aria-label="숫자나 칸 이름" placeholder="숫자나 칸 이름" list="pp-nums" onChange={e => on({ b: e.target.value })} /><datalist id="pp-nums">{list.filter(num).map(c => <option key={c.name} value={c.name} />)}</datalist></>}</>; }}
    </Rows></>);
    case 'join': { const L = input.left || [], R = input.right || []; return (<><h3>무엇이 같으면 붙일까</h3><div className="pp-pair"><Pick value={conf.leftKey} cols={L} label="왼쪽 표의 칸" none="왼쪽 표의 칸" onChange={leftKey => set({ leftKey })} /><span>=</span><Pick value={conf.rightKey} cols={R} label="오른쪽 표의 칸" none="오른쪽 표의 칸" onChange={rightKey => set({ rightKey })} /></div><h3>짝이 없는 줄은</h3><Choose value={conf.how} of={{ left: '왼쪽 표의 줄은 모두 남기기', inner: '짝이 있는 줄만 남기기' }} label="짝이 없는 줄" onChange={how => set({ how })} /><p className="ed-hint">오른쪽 표에 같은 값이 여러 줄이면 왼쪽 줄이 그만큼 늘어나요. 보통 오른쪽에는 한 줄만 있는 표(회원, 상품)를 놓아요.</p></>); }
    case 'group': return (<><h3>무엇별로</h3><Rows items={conf.keys} add="+ 기준" fresh={() => { const d = first(when); return d ? { col: d, by: 'day', as: 'day' } : { col: cols[0]?.name || '', by: '', as: '' }; }} onChange={keys => set({ keys })}>
      {(k, on) => { const isDay = when({ kind: kind(k.col) }); return <><Pick value={k.col} cols={cols} label="기준 칸" onChange={col => { const w = when({ kind: kind(col) }); on({ col, by: w ? 'day' : '', as: w ? 'day' : '' }); }} />{isDay && <Choose value={k.by} of={{ day: '날짜별', month: '달별', '': '있는 그대로' }} label="날짜 단위" onChange={by => on({ by, as: !by ? '' : k.as && k.as !== k.by ? k.as : by })} />}{k.by && <input value={k.as} aria-label="나올 칸 이름" placeholder="나올 칸 이름" onChange={e => on({ as: e.target.value })} />}</>; }}
    </Rows><h3>무엇을 셀까</h3><Rows items={conf.aggs} add="+ 셈" fresh={() => (cols.some(num) ? { fn: 'sum', col: first(num), as: '' } : { fn: 'count', col: '', as: '' })} onChange={aggs => set({ aggs })}>
      {(g, on) => <><Choose value={g.fn} of={AGGS} label="세는 방법" onChange={fn => on({ fn, ...(fn === 'count' ? { col: '' } : {}) })} />{g.fn !== 'count' && <Pick value={g.col} cols={g.fn === 'nunique' ? cols : cols.filter(c => num(c) || (when(c) && /max|min/.test(g.fn)))} label="셀 칸" onChange={col => on({ col })} />}<input value={g.as} aria-label="나올 칸 이름" placeholder="나올 칸 이름" onChange={e => on({ as: e.target.value })} /></>}
    </Rows></>);
    case 'dedupe': return (<><h3>무엇이 같으면 중복일까</h3><Several value={conf.keys} cols={cols} label="중복 기준" onChange={keys => set({ keys })} /><h3>어느 줄을 남길까</h3><Pick value={conf.latest} cols={cols} none="먼저 나온 줄" label="가장 큰 값을 남길 칸" onChange={latest => set({ latest })} /><p className="ed-hint">{conf.latest ? `${conf.latest}가 가장 큰(나중) 줄을 남겨요.` : '고친 시각 같은 칸을 고르면 가장 나중 줄을 남겨요.'}</p></>);
    case 'check': return (<><h3>모두 맞아야 지나가기</h3><Rows items={conf.rules} add="+ 검사" fresh={() => ({ col: cols[0]?.name || '', test: 'notnull', value: '' })} onChange={rules => set({ rules })}>
      {(r, on) => { const k = kind(r.col), size = num({ kind: k }) || when({ kind: k }), can = Object.fromEntries(Object.entries(TESTS).filter(([t]) => !['min', 'max'].includes(t) || size || t === r.test)); return <>{r.test !== 'rows' && <Pick value={r.col} cols={cols} label="칸" onChange={col => on({ col, value: '' })} />}<Choose value={r.test} of={can} label="검사" onChange={test => on({ test, value: '', ...(test === 'rows' ? { col: '' } : r.col ? {} : { col: cols[0]?.name || '' }) })} />{!['notnull', 'unique'].includes(r.test) && <Value kind={r.test === 'rows' ? 'int' : k} value={r.value} many={r.test === 'in'} onChange={value => on({ value })} />}</>; }}
    </Rows><p className="ed-hint">하나라도 어긋나면 파이프라인이 멈추고, 그날 저장한 것은 모두 없던 일이 돼요. 틀린 숫자가 퍼지는 것보다 멈추는 편이 나아요.</p></>);
    case 'fill': return (<><h3>비어 있으면 넣을 값</h3><Rows items={conf.items} add="+ 칸" fresh={() => ({ col: cols[0]?.name || '', value: '' })} onChange={items => set({ items })}>{(f, on) => <><Pick value={f.col} cols={cols} label="칸" onChange={col => on({ col, value: '' })} /><Value kind={kind(f.col)} value={f.value} onChange={value => on({ value })} /></>}</Rows></>);
    case 'select': return (<><h3>남길 칸</h3><Several value={conf.items.map(s => s.col)} cols={cols} label="남길 칸" onChange={names => set({ items: names.map(col => conf.items.find(s => s.col === col) || { col, as: '' }) })} />{conf.items.length > 0 && <><h3>이름 바꾸기</h3><ul className="pp-rows">{conf.items.map((s, i) => <li key={s.col}><div><span>{s.col}</span><input value={s.as} aria-label={`${s.col}의 새 이름`} placeholder="그대로" onChange={e => set({ items: conf.items.map((x, k) => (k === i ? { ...x, as: e.target.value } : x)) })} /></div></li>)}</ul></>}</>);
    case 'save': return (<><label className="ed-title">저장할 표<input value={conf.table} placeholder="daily_sales" onChange={e => set({ table: e.target.value.trim() })} /></label><h3>어떻게 저장할까</h3><Choose value={conf.mode} of={SAVES} label="저장 방법" onChange={mode => set({ mode })} /><p className="ed-hint">{SAVE_WHY[conf.mode]}</p>
      {conf.mode === 'day' && <><h3>날짜 칸</h3><Pick value={conf.day} cols={cols.filter(when)} label="날짜 칸" onChange={day => set({ day })} /></>}
      {conf.mode === 'upsert' && <><h3>무엇이 같으면 같은 줄일까</h3><Several value={conf.keys} cols={cols} label="키" onChange={keys => set({ keys })} /></>}</>);
    default: return null;
  }
}

/** 오른쪽: 고른 상자의 설정 */
export default function StepPane({ node, info, issues, onReview, input, before, onConf, onName, onDrop, onCut, onPick }) {
  const [sure, setSure] = useState(false);
  useEffect(() => { if (!sure) return undefined; const t = setTimeout(() => setSure(false), 4000); return () => clearTimeout(t); }, [sure]);
  return (
    <div className="ed-side pp-side">
      <h2>{KINDS[node.kind].name}</h2>
      <p className="ed-hint">{KINDS[node.kind].hint}</p>
      <label className="ed-title">이 상자의 이름<input value={node.name} maxLength={60} placeholder="예: 취소한 주문 빼기" onChange={e => onName(e.target.value)} /></label>
      {info.errors.length > 0 && <ul className="pp-errors" role="status">{info.errors.map(t => <li key={t}>{t}</li>)}</ul>}
      {issues.length > 0 && <button type="button" className="pp-risk" onClick={onReview}><b>{issues[0].what.replaceAll('`', '')}</b> {issues.length > 1 ? `외 ${issues.length - 1}개` : ''} — 점검에서 보기</button>}
      <Conf node={node} conf={node.conf} set={onConf} input={input} out={info.cols} />
      {before.length > 0 && <><h3>앞 상자</h3><ul className="ed-rels">{before.map(b => <li key={b.port}><button type="button" onClick={() => onPick(b.id)}>{b.name}</button><button type="button" className="ed-cut" onClick={() => onCut(b.port)}>선 끊기</button></li>)}</ul></>}
      {node.kind !== 'save' && info.cols.length > 0 && <><h3>여기서 나가는 칸 {info.cols.length}개</h3><ul className="pp-out">{info.cols.map(c => <li key={c.name}><b>{c.name}</b> <small>{TYPES[c.kind]}</small></li>)}</ul></>}
      <button type="button" className="ed-del ed-drop" onClick={() => (sure ? onDrop() : setSure(true))}>{sure ? '한 번 더 누르면 지워요' : '상자 지우기'}</button>
    </div>
  );
}
