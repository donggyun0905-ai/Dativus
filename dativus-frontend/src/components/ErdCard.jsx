import { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { createErd } from '../api/erdDocs';
import { layoutErd, issueMarks, BOX_W, HEAD_H, ROW_H } from '../utils/erdLayout';
import IssueList from './IssueList';
import { ISSUE_COLOR as COLOR } from '../utils/issueColor';

const LINE = '#64748b';
const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function ErdSvg({ chart, svgRef, zoom, picked, onPick }) {
  const { boxes, edges, width, height } = useMemo(() => layoutErd(chart.tables, chart.relations), [chart]);
  // 표를 고르면 이어진 것만 또렷하게 (표가 많으면 선을 눈으로 따라갈 수 없다)
  const near = useMemo(() => (picked ? new Set([picked, ...edges.filter(e => e.from === picked || e.to === picked).flatMap(e => [e.from, e.to])]) : null), [picked, edges]);
  const marks = useMemo(() => issueMarks(chart.issues), [chart]);
  return (
    <svg ref={svgRef} xmlns="http://www.w3.org/2000/svg" width={width * zoom} height={height * zoom} viewBox={`0 0 ${width} ${height}`}
      role="img" aria-label={`${chart.title}: 테이블 ${chart.tables.length}개, 관계 ${edges.length}개`}
      fontFamily="'Apple SD Gothic Neo','Malgun Gothic','Noto Sans KR',sans-serif" style={{ display: 'block' }}>
      <rect width={width} height={height} fill="#ffffff" />
      {edges.map((e, i) => (
        <g key={i} fill="none" stroke={near && (e.from === picked || e.to === picked) ? '#4f46e5' : LINE} strokeWidth={near && (e.from === picked || e.to === picked) ? 2.4 : 1.4}
          opacity={near && e.from !== picked && e.to !== picked ? 0.12 : 1}>
          <path d={e.path} strokeLinejoin="round" strokeDasharray={e.guess ? '5 4' : undefined} />
          {/* 까마귀 발: 여럿(자식) 쪽 / 막대: 하나(부모) 쪽 */}
          <path d={`M${e.x1} ${e.y1 - 5} L${e.x1 + e.out * 9} ${e.y1} L${e.x1} ${e.y1 + 5}`} />
          <path d={`M${e.x2 + e.inn * 7} ${e.y2 - 5} v10`} />
        </g>
      ))}
      {chart.tables.map(t => {
        const b = boxes[t.name];
        return (
          <g key={t.name} transform={`translate(${b.x} ${b.y})`} opacity={near && !near.has(t.name) ? 0.25 : 1} style={{ cursor: 'pointer' }}
            onClick={() => onPick(picked === t.name ? '' : t.name)}>
            <rect width={b.w} height={b.h} rx="8" fill="#fff" stroke={picked === t.name ? '#6366f1' : '#cbd5e1'} strokeWidth={picked === t.name ? 3 : 1} />
            <path d={`M0 ${HEAD_H} V8 a8 8 0 0 1 8 -8 H${b.w - 8} a8 8 0 0 1 8 8 V${HEAD_H} Z`} fill="#312e81" />
            <text x="10" y="22" fontSize="13" fontWeight="700" fill="#fff">
              {cut(t.name, t.label ? 17 : 24)}{t.label && <tspan dx="6" fontSize="11" fontWeight="400" fill="#c7d2fe">{cut(t.label, 7)}</tspan>}
            </text>
            {marks[t.name] && (
              <g><title>{marks[t.name].text}</title><circle cx={b.w - 14} cy="17" r="8" fill={COLOR[marks[t.name].level]} stroke="#fff" />
                <text x={b.w - 14} y="21" fontSize="11" fontWeight="700" fill="#fff" textAnchor="middle">!</text></g>
            )}
            {t.columns.map((c, i) => (
              <g key={c.name} transform={`translate(0 ${HEAD_H + 3 + i * ROW_H})`}>
                {marks[`${t.name}.${c.name}`] && <rect x="2" y="1" width={b.w - 4} height={ROW_H - 2} rx="4" fill={COLOR[marks[`${t.name}.${c.name}`].level]} fillOpacity="0.14" />}
                <title>{`${marks[`${t.name}.${c.name}`] ? `${marks[`${t.name}.${c.name}`].text}\n` : ''}${c.name} ${c.type}${c.pk ? ' · 기본 키' : ''}${c.fk ? ` · ${c.fk} 참조` : ''}`}</title>
                <text x="10" y="15" fontSize="9" fontWeight="700" fill={c.pk ? '#b45309' : '#4338ca'}>{c.pk ? 'PK' : c.fk ? 'FK' : ''}</text>
                <text x="30" y="15" fontSize="12" fontWeight={c.pk ? 700 : 400} fill="#1e293b">{cut(c.name, 17)}</text>
                <text x={BOX_W - 8} y="15" fontSize="9.5" textAnchor="end" fill="#64748b">{cut(c.type || '', 13)}</text>
              </g>
            ))}
          </g>
        );
      })}
    </svg>
  );
}

const btn = { border: '1px solid #d5d5ea', background: '#fff', color: '#4338ca', borderRadius: '6px', padding: '4px 10px', fontSize: '12px', cursor: 'pointer', whiteSpace: 'nowrap' };

/** 캔버스의 ERD. 좁은 칸에서는 줄여 보이고, '크게 보기'로 화면 전체에서 본다 */
export default function ErdCard({ chart }) {
  const svgRef = useRef(null);
  const [big, setBig] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [picked, setPicked] = useState('');
  const [opening, setOpening] = useState(''), navigate = useNavigate();
  if (!Array.isArray(chart.tables) || !Array.isArray(chart.relations)) return null;

  const save = () => {
    const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svgRef.current)], { type: 'image/svg+xml' }));
    const a = document.createElement('a');
    a.href = url; a.download = `${chart.title || 'ERD'}.svg`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const editHere = async () => {
    setOpening('여는 중…');
    try { navigate(`/erd/${(await createErd({ title: chart.title || 'ERD', sql: chart.sql, layout: {} })).id}`); } catch (e) { setOpening(e.message); }
  };
  const guess = chart.relations.some(r => r.guess);
  const legend = (
    <p style={{ margin: '8px 0 0', fontSize: '11.5px', color: '#666' }}>
      갈라진 쪽이 여럿, 막대 쪽이 하나 · 표를 누르면 이어진 것만 보여요{guess ? ' · 점선은 이름으로 짐작한 관계' : ''}
    </p>
  );
  return (
    <div style={{ background: '#fff', border: '1px solid #ececf4', borderRadius: '14px', padding: '14px', marginBottom: '14px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '10px', flexWrap: 'wrap' }}>
        <strong style={{ flex: 1, minWidth: 0, fontSize: '13px', color: '#111' }}>{chart.title}</strong>
        <button style={btn} onClick={() => setBig(true)}>크게 보기</button>
        {chart.sql && <button style={{ ...btn, background: '#4338ca', color: '#fff' }} disabled={opening === '여는 중…'} onClick={editHere}>편집하기</button>}
        <button style={btn} onClick={save}>그림 저장</button>
      </div>
      {opening && <p role="status" style={{ margin: '0 0 8px', fontSize: '12px', color: '#7c2d12' }}>{opening}</p>}
      {!big && <div style={{ overflow: 'auto', maxHeight: '70vh' }}><ErdSvg chart={chart} svgRef={svgRef} zoom={0.75} picked={picked} onPick={setPicked} /></div>}
      {legend}
      <IssueList issues={chart.issues} title="이렇게 하면 문제가 생길 수 있어요" onPick={f => setPicked(f?.table || '')}
        where={f => (f.column ? `${f.table}.${f.column}` : f.table)} />
      {big && (
        <div role="dialog" aria-modal="true" aria-label={chart.title} onKeyDown={e => { if (e.key === 'Escape') setBig(false); }}
          style={{ position: 'fixed', inset: 0, zIndex: 3000, background: '#fff', display: 'flex', flexDirection: 'column' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '10px 16px', borderBottom: '1px solid #e5e7eb' }}>
            <strong style={{ flex: 1, fontSize: '15px', color: '#111' }}>{chart.title}</strong>
            <button style={btn} aria-label="작게" onClick={() => setZoom(z => Math.max(0.4, +(z - 0.2).toFixed(1)))}>−</button>
            <span style={{ fontSize: '12px', color: '#555', minWidth: '38px', textAlign: 'center' }}>{Math.round(zoom * 100)}%</span>
            <button style={btn} aria-label="크게" onClick={() => setZoom(z => Math.min(2, +(z + 0.2).toFixed(1)))}>+</button>
            <button style={btn} onClick={save}>그림 저장</button>
            <button style={btn} autoFocus onClick={() => setBig(false)}>닫기</button>
          </div>
          <div style={{ flex: 1, overflow: 'auto', padding: '16px' }}><ErdSvg chart={chart} svgRef={svgRef} zoom={zoom} picked={picked} onPick={setPicked} /></div>
          <div style={{ padding: '0 16px 12px' }}>{legend}</div>
        </div>
      )}
    </div>
  );
}
