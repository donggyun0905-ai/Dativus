import { useState, useEffect } from 'react';
import {
  PieChart, Pie, Cell, Tooltip, Legend, ResponsiveContainer,
  BarChart, Bar, XAxis, YAxis, CartesianGrid,
} from 'recharts';

import ErdCard from './ErdCard';
import FlowCard from './FlowCard';

const PALETTE = ['#6366f1', '#8b5cf6', '#10b981', '#f59e0b', '#ef4444', '#3b82f6', '#a78bfa'];

function ChartWrapper({ accentColor, title, children }) {
  return (
    <div style={{
      backgroundColor: '#fff',
      borderRadius: '14px',
      marginBottom: '14px',
      boxShadow: '0 1px 6px rgba(0,0,0,0.07)',
      border: '1px solid #f0f0f0',
      overflow: 'hidden',
    }}>
      <div style={{
        height: '3px',
        background: accentColor || `linear-gradient(90deg, ${PALETTE[0]}, ${PALETTE[1]})`,
      }} />
      <div style={{ padding: '16px 18px 18px' }}>
        <p style={{ fontSize: '13px', fontWeight: '700', color: '#111', marginBottom: '10px', letterSpacing: '-0.01em' }}>{title}</p>
        {children}
      </div>
    </div>
  );
}

// 비율 글자를 도넛 고리 안쪽에 쓴다 (바깥에 쓰면 카드 위로 잘렸다). 5% 미만 조각은 생략
const RAD = Math.PI / 180;
function renderPieLabel({ cx, cy, midAngle, innerRadius, outerRadius, percent }) {
  if (percent < 0.05) return null;
  const r = innerRadius + (outerRadius - innerRadius) / 2;
  const x = cx + r * Math.cos(-midAngle * RAD);
  const y = cy + r * Math.sin(-midAngle * RAD);
  return (
    <text x={x} y={y} fill="#fff" fontSize={11} fontWeight={700} textAnchor="middle" dominantBaseline="central">
      {`${(percent * 100).toFixed(0)}%`}
    </text>
  );
}

function PieChartCard({ chart }) {
  const data = chart.data.map((d, i) => ({ ...d, color: d.color || PALETTE[i % PALETTE.length] }));
  return (
    <ChartWrapper accentColor={data[0]?.color} title={chart.title}>
      <ResponsiveContainer width="100%" height={240}>
        <PieChart>
          <Pie data={data} cx="50%" cy="45%" innerRadius={46} outerRadius={80} dataKey="value"
            label={renderPieLabel} labelLine={false}>
            {data.map((e, i) => <Cell key={i} fill={e.color} />)}
          </Pie>
          <Tooltip formatter={(v, name) => [v, name]} />
          <Legend iconSize={9} wrapperStyle={{ fontSize: '11px', paddingTop: '6px' }} />
        </PieChart>
      </ResponsiveContainer>
    </ChartWrapper>
  );
}

const TIP = { borderRadius: '8px', border: 'none', boxShadow: '0 4px 16px rgba(0,0,0,0.12)', fontSize: '12px' };
const WORK_COLOR = PALETTE[0];
const BREAK_COLOR = '#d97706';

// unit이 'min'인 차트는 1120 대신 18시간 40분으로 쓴다
function minutesText(v) {
  const m = Math.round(Number(v) || 0);
  const h = Math.floor(m / 60);
  if (!h) return `${m}분`;
  return m % 60 ? `${h}시간\u00a0${m % 60}분` : `${h}시간`;
}

// 축 눈금: 긴 기간은 시간, 짧은 기간은 분
function minuteTicks(max) {
  const step = [15, 30, 60, 120, 180, 240, 360, 600, 1200, 2400, 6000].find(s => max / s <= 4) || Math.ceil(max / 240) * 60;
  return Array.from({ length: Math.max(1, Math.ceil(max / step)) + 1 }, (_, i) => i * step);
}

// 이름이 길면(사이트 주소, 앱 이름) 가로 막대로 그린다. 세로 막대는 자리가 모자라 이름을 건너뛴다
function BarChartCard({ chart }) {
  const isMin = chart.unit === 'min';
  const fmt = isMin ? minutesText : v => v;
  const hasBreak = chart.data.some(d => d.break !== undefined);
  const wide = chart.data.some(d => String(d.name).length > 5) && chart.data.length > 3;
  if (wide) {
    return (
      <ChartWrapper accentColor={WORK_COLOR} title={chart.title}>
        <ResponsiveContainer width="100%" height={chart.data.length * 30 + 30}>
          <BarChart data={chart.data} layout="vertical" margin={{ top: 0, right: isMin ? 84 : 34, left: 0, bottom: 0 }}>
            <XAxis type="number" hide />
            <YAxis type="category" dataKey="name" width={118} interval={0} axisLine={false} tickLine={false}
              tick={{ fontSize: 11, fill: '#666' }}
              tickFormatter={n => (String(n).length > 17 ? `${String(n).slice(0, 16)}…` : n)} />
            <Tooltip contentStyle={TIP} formatter={v => [fmt(v), isMin ? '시간' : '값']} />
            <Bar dataKey="value" radius={[0, 4, 4, 0]} barSize={16} fill={WORK_COLOR}
              label={{ position: 'right', fontSize: 11, fill: '#555', formatter: fmt }} />
          </BarChart>
        </ResponsiveContainer>
      </ChartWrapper>
    );
  }
  const max = Math.max(0, ...chart.data.map(d => (Number(d.value) || 0) + (Number(d.break) || 0)));
  const ticks = isMin ? minuteTicks(max) : undefined;
  return (
    <ChartWrapper accentColor={WORK_COLOR} title={chart.title}>
      <ResponsiveContainer width="100%" height={hasBreak ? 224 : 200}>
        <BarChart data={chart.data} margin={{ top: 4, right: 8, left: isMin ? -8 : -22, bottom: 4 }}>
          <CartesianGrid vertical={false} stroke="#f0f0f0" />
          <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#777' }} axisLine={false} tickLine={false} />
          <YAxis tick={{ fontSize: 11, fill: '#777' }} axisLine={false} tickLine={false} ticks={ticks}
            interval={ticks ? 0 : 'preserveEnd'} domain={ticks ? [0, ticks[ticks.length - 1]] : undefined} tickFormatter={fmt} />
          <Tooltip contentStyle={TIP} formatter={(v, name, item) => [item?.payload?.empty ? '기록 없음' : fmt(v), name]} />
          <Bar dataKey="value" name={hasBreak || isMin ? '작업' : '값'} stackId="a" maxBarSize={32} fill={WORK_COLOR}
            radius={hasBreak ? 0 : [4, 4, 0, 0]} stroke="#fff" strokeWidth={hasBreak ? 1 : 0} />
          {hasBreak && <Bar dataKey="break" name="쉬는 시간" stackId="a" maxBarSize={32} fill={BREAK_COLOR} radius={[4, 4, 0, 0]} stroke="#fff" strokeWidth={1} />}
          {hasBreak && <Legend iconSize={9} wrapperStyle={{ fontSize: '11px' }} formatter={t => <span style={{ color: '#555' }}>{t}</span>} />}
        </BarChart>
      </ResponsiveContainer>
      {chart.data.some(d => d.empty) && (
        <p style={{ fontSize: '11px', color: '#777', margin: '8px 0 0' }}>
          기록 없는 날: {chart.data.filter(d => d.empty).map(d => d.name).join(', ')}
        </p>
      )}
    </ChartWrapper>
  );
}

function ProgressCard({ chart }) {
  return (
    <ChartWrapper accentColor={PALETTE[3]} title={chart.title}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '13px' }}>
        {chart.data.map((item, i) => {
          const color = item.color || PALETTE[i % PALETTE.length];
          const pct = Math.min(Math.max(Number(item.value) || 0, 0), 100);
          return (
            <div key={i}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '5px' }}>
                <span style={{ fontSize: '12px', color: '#555', fontWeight: '500' }}>{item.name}</span>
                <span style={{ fontSize: '12px', fontWeight: '700', color }}>{pct}%</span>
              </div>
              <div style={{ background: '#f3f4f6', borderRadius: '999px', height: '8px', overflow: 'hidden' }}>
                <div style={{ width: `${pct}%`, background: `linear-gradient(90deg, ${color}cc, ${color})`, height: '100%', borderRadius: '999px', transition: 'width 0.7s cubic-bezier(0.4,0,0.2,1)' }} />
              </div>
            </div>
          );
        })}
      </div>
    </ChartWrapper>
  );
}

function ScorecardCard({ chart }) {
  return (
    <ChartWrapper accentColor={`linear-gradient(90deg, ${PALETTE[0]}, ${PALETTE[2]})`} title={chart.title}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '10px' }}>
        {chart.data.map((item, i) => {
          const color = PALETTE[i % PALETTE.length];
          return (
            <div key={i} style={{
              borderRadius: '12px', padding: '14px 10px', textAlign: 'center',
              background: `linear-gradient(135deg, ${color}10, ${color}06)`,
              border: `1px solid ${color}25`,
            }}>
              <div style={{ fontSize: String(item.value).length > 8 ? '15px' : '21px', fontWeight: '800', color, letterSpacing: '-0.03em', lineHeight: 1.2, wordBreak: 'keep-all', overflowWrap: 'anywhere' }}>{item.value}</div>
              <div style={{ fontSize: '11px', color: '#666', marginTop: '5px', fontWeight: '600' }}>{item.name}</div>
              {item.note && <div style={{ fontSize: '11px', color: '#777', marginTop: '3px', lineHeight: 1.4, wordBreak: 'keep-all', overflowWrap: 'anywhere' }}>{item.note}</div>}
            </div>
          );
        })}
      </div>
    </ChartWrapper>
  );
}

// 비교·계획 표: rows가 줄마다 칸 배열. 글이 길 수 있어 줄바꿈한다
function RowsTableCard({ chart }) {
  const cols = chart.columns || [];
  return (
    <ChartWrapper accentColor={PALETTE[1]} title={chart.title}>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px', tableLayout: 'fixed' }}>
        <thead>
          <tr>{cols.map((c, j) => (
            <th key={j} style={{ textAlign: 'left', color: '#888', fontWeight: 600, padding: '4px 6px', borderBottom: '1px solid #eee', wordBreak: 'keep-all' }}>{c}</th>
          ))}</tr>
        </thead>
        <tbody>
          {chart.rows.map((row, i) => (
            <tr key={i}>{row.map((cell, j) => (
              <td key={j} style={{
                padding: '6px', borderBottom: '1px solid #f5f5f5', color: j === 0 ? '#666' : '#333',
                fontWeight: j === 0 ? 600 : 400, verticalAlign: 'top', wordBreak: 'keep-all', overflowWrap: 'anywhere', lineHeight: 1.5,
              }}>{cell}</td>
            ))}</tr>
          ))}
        </tbody>
      </table>
    </ChartWrapper>
  );
}

// 표: 작업 대시보드의 '가장 오래 본 창' 같은 목록. columns가 없으면 이름/값 두 칸
function TableCard({ chart }) {
  if (Array.isArray(chart.rows)) return <RowsTableCard chart={chart} />;
  const cols = chart.columns || ['항목', '값'];
  const keys = cols.length >= 3 ? ['name', 'place', 'value'] : ['name', 'value'];
  return (
    <ChartWrapper accentColor={PALETTE[1]} title={chart.title}>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
        <thead>
          <tr>{cols.map((c) => (
            <th key={c} style={{ textAlign: 'left', color: '#888', fontWeight: 600, padding: '4px 6px', borderBottom: '1px solid #eee' }}>{c}</th>
          ))}</tr>
        </thead>
        <tbody>
          {chart.data.map((row, i) => (
            <tr key={i}>{keys.map((k, j) => (
              <td key={k} title={String(row[k] ?? '')} style={{
                padding: '6px', borderBottom: '1px solid #f5f5f5', color: '#444',
                maxWidth: j === 0 ? '180px' : undefined, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                fontWeight: j === keys.length - 1 ? 700 : 400,
              }}>{row[k]}</td>
            ))}</tr>
          ))}
        </tbody>
      </table>
    </ChartWrapper>
  );
}

function renderChart(chart) {
  switch (chart.chartType) {
    case 'pie':       return <PieChartCard key={chart.id} chart={chart} />;
    case 'bar':       return <BarChartCard key={chart.id} chart={chart} />;
    case 'progress':  return <ProgressCard key={chart.id} chart={chart} />;
    case 'scorecard': return <ScorecardCard key={chart.id} chart={chart} />;
    case 'erd':       return <ErdCard key={chart.id} chart={chart} />;
    case 'flow':      return <FlowCard key={`${chart.id}-${(chart.issues || []).map(f => f.what).join()}`} chart={chart} />;
    case 'table':     return <TableCard key={chart.id} chart={chart} />;
    default:          return null;
  }
}

export default function CanvasArea({ isCanvasOpen, setIsCanvasOpen, canvasData, canvasWidth = 420, onReset }) {
  const [localData, setLocalData] = useState(canvasData);

  useEffect(() => { setLocalData(canvasData); }, [canvasData]);

  const handleReset = () => { setLocalData(null); onReset(); };

  return (
    <div style={{
      width: isCanvasOpen ? `${canvasWidth}px` : '0px',
      flexShrink: 0,
      opacity: isCanvasOpen ? 1 : 0,
      transition: 'width 0.25s ease, opacity 0.25s ease',
      display: 'flex',
      flexDirection: 'column',
      backgroundColor: '#f7f8fc',
      overflow: 'hidden',
      borderLeft: isCanvasOpen ? '1px solid #e8e8ef' : 'none',
      position: 'relative',
    }}>
      {/* 헤더 */}
      <div style={{
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        padding: '16px 20px',
        background: 'linear-gradient(135deg, #0f0f12 0%, #1a1a2e 100%)',
        minWidth: '260px', flexShrink: 0,
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
          <div style={{
            width: '28px', height: '28px', borderRadius: '8px',
            background: 'linear-gradient(135deg, #6366f1, #8b5cf6)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: '13px', flexShrink: 0,
          }}>✦</div>
          <div style={{ minWidth: 0 }}>
            <div title={localData?.title || ''} style={{ fontSize: '13px', fontWeight: '700', color: '#fff', letterSpacing: '-0.01em', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {localData ? (localData.title || '데이터 대시보드') : 'Dativus 캔버스'}
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
          {localData && (
            <button onClick={handleReset} style={{
              fontSize: '11px', padding: '4px 10px',
              background: 'rgba(255,255,255,0.1)', color: 'rgba(255,255,255,0.7)',
              border: '1px solid rgba(255,255,255,0.15)', borderRadius: '6px',
              cursor: 'pointer', fontWeight: '600', transition: 'all 0.15s', whiteSpace: 'nowrap',
            }}
              onMouseEnter={e => { e.currentTarget.style.background = 'rgba(255,255,255,0.18)'; }}
              onMouseLeave={e => { e.currentTarget.style.background = 'rgba(255,255,255,0.1)'; }}
            >초기화</button>
          )}
          <button onClick={() => setIsCanvasOpen(false)} style={{
            background: 'rgba(255,255,255,0.08)', border: 'none',
            color: 'rgba(255,255,255,0.5)', borderRadius: '6px',
            width: '28px', height: '28px', cursor: 'pointer', fontSize: '13px',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            transition: 'all 0.15s',
          }}
            onMouseEnter={e => { e.currentTarget.style.background = 'rgba(255,255,255,0.16)'; e.currentTarget.style.color = '#fff'; }}
            onMouseLeave={e => { e.currentTarget.style.background = 'rgba(255,255,255,0.08)'; e.currentTarget.style.color = 'rgba(255,255,255,0.5)'; }}
          >✕</button>
        </div>
      </div>

      {/* 바디 */}
      <div style={{ flex: 1, padding: '16px 16px', overflowY: 'auto', minWidth: '260px' }}>
        {!localData ? (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100%', textAlign: 'center', gap: '0' }}>
            <div style={{
              width: '64px', height: '64px', borderRadius: '20px',
              background: 'linear-gradient(135deg, #6366f110, #8b5cf610)',
              border: '1px solid #6366f120',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontSize: '28px', marginBottom: '16px',
            }}>✦</div>
            <p style={{ color: '#333', fontSize: '15px', fontWeight: '700', marginBottom: '8px' }}>대시보드가 여기에 생성됩니다</p>
            <p style={{ color: '#aaa', fontSize: '12px', lineHeight: '1.7', maxWidth: '220px' }}>목표 설정, 기술 비교, 계획 수립 등을 AI에게 물어보세요</p>
          </div>
        ) : (
          <div>
            {(localData.charts || []).map(chart => renderChart(chart))}
            {localData.description && (
              <p style={{ fontSize: '12px', color: '#666', lineHeight: 1.6, margin: '2px 4px 8px', wordBreak: 'keep-all' }}>{localData.description}</p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
