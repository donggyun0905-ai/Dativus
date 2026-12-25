import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ReactFlow, Background, Controls, ConnectionMode, MiniMap, Panel, SelectionMode, useNodesState, useReactFlow } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import TableNode from './TableNode';
import MemoNode from './MemoNode';
import { GROUP_COLORS, MEMO_COLORS, MEMO_W, groupOf } from '../../utils/erdTidy';
import { NODE_W } from '../../utils/erdPlace';

const nodeTypes = { table: TableNode, memo: MemoNode };
const MEMO = 'memo:', isMemo = (n) => n.type === 'memo';
// 전체 보기의 여백. 숫자로 적으면 비율이 아니라 픽셀이다. 위쪽은 묶음 이름표 자리
const ROOM = { top: '58px', right: '6%', bottom: '6%', left: '6%' };
const ADD_KEYS = ['Shift', 'Control', 'Meta'];
const handleColumn = (h) => (h ? h.slice(2) : '');

export default function ErdCanvas({ model, spots, picked, onPick, onAdd, onMove, onLink, fitKey, look, marks, fresh, extra, notes, chosen, onChoose, choose, memo, centerRef, groupId, onGroup, onNotes }) {
  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const flow = useReactFlow();
  const [boxing, setBoxing] = useState(false);             // 빈 곳을 끌면 옮기기 대신 여러 개 고르기
  const dragging = useRef(false), spotsNow = useRef(spots), memosNow = useRef(extra.memos), host = useRef(null);
  useEffect(() => { spotsNow.current = spots; memosNow.current = extra.memos; });
  useEffect(() => {                                        // 새 메모를 놓을, 지금 보이는 한가운데
    centerRef.current = () => { const r = host.current.getBoundingClientRect(); return flow.screenToFlowPosition({ x: r.left + r.width / 2, y: r.top + r.height / 3 }); };
  }, [centerRef, flow]);
  const many = chosen.length > 1;

  const near = useMemo(() => {
    if (!picked.table || model.tables.length < 9) return null;      // 표가 몇 개 없으면 흐리게 할 까닭이 없다
    const out = new Set([picked.table]);
    model.relations.forEach(r => { if (r.from === picked.table) out.add(r.to); if (r.to === picked.table) out.add(r.from); });
    return out;
  }, [picked.table, model]);

  useEffect(() => {
    if (dragging.current) return;
    setNodes(old => [...model.tables.map(t => ({
      ...(old.find(n => n.id === t.name) || {}), id: t.name, type: 'table', position: spots[t.name] || { x: 0, y: 0 }, width: NODE_W,
      data: { table: t, picked: picked.table === t.name, pickedColumn: picked.table === t.name ? picked.column : '', dim: fresh ? !fresh[t.name] : !!near && !near.has(t.name), mark: marks[t.name], fresh: fresh?.[t.name], notes, many, color: GROUP_COLORS[groupOf(extra, t.name)?.color], onPick, onAdd },
    })), ...extra.memos.map(m => ({
      ...(old.find(n => n.id === MEMO + m.id) || {}), id: MEMO + m.id, type: 'memo', position: { x: m.x, y: m.y }, width: MEMO_W, connectable: false, data: { note: m, fresh: memo.fresh === m.id, locked: !!fresh, onSave: memo.onSave, onDrop: memo.onDrop },
    }))]);
  }, [model, spots, picked, near, marks, fresh, extra, notes, many, memo, onPick, onAdd, setNodes]);

  useEffect(() => {                                        // 묶음을 누르면 그 표들을 고른다
    if (!choose) return;
    const want = new Set(choose.names);
    setNodes(old => old.map(n => (!!n.selected === want.has(n.id) ? n : { ...n, selected: want.has(n.id) })));
    if (choose.show && want.size) flow.fitView({ nodes: [...want].map(id => ({ id })), padding: ROOM, maxZoom: 1, duration: 250 });
  }, [choose, flow, setNodes]);
  const onSelectionChange = useCallback(({ nodes: on }) => onChoose(on.filter(n => !isMemo(n)).map(n => n.id)), [onChoose]);
  const settle = (moved) => {
    dragging.current = false;
    const at = (list) => Object.fromEntries(list.map(n => [n.id.startsWith(MEMO) ? n.id.slice(MEMO.length) : n.id, { x: Math.round(n.position.x), y: Math.round(n.position.y) }]));
    if (moved.length) onMove(at(moved.filter(n => !isMemo(n))), at(moved.filter(isMemo)));
  };

  useEffect(() => { const t = setTimeout(() => flow.fitView({ padding: ROOM, maxZoom: 1, duration: 200 }), 60); return () => clearTimeout(t); }, [fitKey, flow]);

  useEffect(() => {                                        // 목록에서 고른 표로 찾아가기
    const p = look?.table && spotsNow.current[look.table];
    const m = look?.memo && memosNow.current.find(x => x.id === look.memo);
    if (p || m) flow.setCenter((p || m).x + NODE_W / 2, (p || m).y + (p ? 120 : 60), { zoom: 0.9, duration: 250 });
  }, [look, flow]);

  const at = useMemo(() => Object.fromEntries(nodes.map(n => [n.id, n.position.x])), [nodes]);
  const edges = useMemo(() => model.relations.filter(r => at[r.from] !== undefined && at[r.to] !== undefined).map(r => {
    const key = model.tables.find(t => t.name === r.to).columns.find(c => c.pk)?.name ?? '';
    // 위아래로 놓인 표는 둘 다 오른쪽으로 나가서 돌아온다 (사이에 낀 표를 가로지르지 않게)
    const stacked = Math.abs(at[r.to] - at[r.from]) < NODE_W, right = stacked || at[r.to] > at[r.from];
    const hot = picked.relation === r.id, on = hot || picked.table === r.from || picked.table === r.to;
    return {
      id: r.id, source: r.from, target: r.to, sourceHandle: `${right ? 'r' : 'l'}:${r.column}`, targetHandle: `${stacked || !right ? 'r' : 'l'}:${key}`, type: 'smoothstep', interactionWidth: 18,
      markerStart: 'erd-many', markerEnd: 'erd-one', style: { stroke: on ? '#4f46e5' : '#7c8798', strokeWidth: hot ? 3 : on ? 2 : 1.4, opacity: near && !on ? 0.15 : 1 }, zIndex: on ? 5 : 0,
    };
  }), [model, at, picked, near]);

  // 점 위가 아니라 표 아무 데나 놓아도 이어지게
  const onConnectEnd = useCallback((event, state) => {
    if (!state?.fromNode) return;
    const p = 'changedTouches' in event ? event.changedTouches[0] : event;
    const over = document.elementFromPoint(p.clientX, p.clientY)?.closest?.('.react-flow__node')?.getAttribute('data-id');
    const target = state.toNode?.id || over;
    if (!target) return;
    const from = handleColumn(state.fromHandle?.id), to = state.toHandle && state.toNode?.id === target ? handleColumn(state.toHandle.id) : '';
    if (target === state.fromNode.id && (!state.isValid && state.toHandle?.id === state.fromHandle?.id)) return;
    onLink({ table: state.fromNode.id, column: from }, { table: target, column: to });
  }, [onLink]);

  return (
    <div className="ed-flow" ref={host}>
    <ReactFlow
      nodes={nodes} edges={edges} nodeTypes={nodeTypes} onNodesChange={onNodesChange} connectionMode={ConnectionMode.Loose} connectionRadius={14}
      onNodeDragStart={() => { dragging.current = true; }}
      onNodeDragStop={(_, _node, moved) => settle(moved)} onSelectionDragStart={() => { dragging.current = true; }} onSelectionDragStop={(_, moved) => settle(moved)}
      onNodeClick={(ev, node) => { if (!(ev.shiftKey || ev.ctrlKey || ev.metaKey) && many) setNodes(old => old.map(n => ({ ...n, selected: n.id === node.id }))); }}
      onSelectionChange={onSelectionChange} selectionMode={SelectionMode.Partial} selectionOnDrag={boxing} panOnDrag={boxing ? [1, 2] : true} multiSelectionKeyCode={ADD_KEYS} selectionKeyCode="Shift" disableKeyboardA11y
      onConnectEnd={onConnectEnd} onEdgeClick={(_, e) => onPick('', '', e.id)} onPaneClick={() => onPick('')}
      nodesDraggable={!fresh} nodesConnectable={!fresh} deleteKeyCode={null} minZoom={0.1} maxZoom={1.6} zoomOnDoubleClick={false} elementsSelectable={!fresh} nodesFocusable={false} edgesFocusable={false}
    >
      <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true">
        <defs>
          <marker id="erd-many" viewBox="0 0 14 14" markerWidth="14" markerHeight="14" refX="1" refY="7" orient="auto" markerUnits="userSpaceOnUse"><path d="M1 1 L12 7 L1 13" fill="none" stroke="#7c8798" strokeWidth="1.5" /></marker>
          <marker id="erd-one" viewBox="0 0 14 14" markerWidth="14" markerHeight="14" refX="12" refY="7" orient="auto" markerUnits="userSpaceOnUse"><path d="M6 1 V13" fill="none" stroke="#7c8798" strokeWidth="1.5" /></marker>
        </defs>
      </svg>
      <Background gap={22} color="#d6dae3" />
      <Controls showInteractive={false} fitViewOptions={{ padding: ROOM, maxZoom: 1 }} />
      {model.tables.length > 12 && <MiniMap pannable zoomable nodeColor={n => (isMemo(n) ? MEMO_COLORS[n.data.note.color] : n.data.color || '#312e81')} />}
      {!fresh && (
        <Panel position="top-left" className="ed-legend">
          {extra.groups.map(g => <button key={g.id} type="button" aria-pressed={groupId === g.id} onClick={() => onGroup(g.id)}><i style={{ background: GROUP_COLORS[g.color] }} />{g.name}</button>)}
        </Panel>
      )}
      {!fresh && (
        <Panel position="top-right" className="ed-modes">
          <button type="button" aria-pressed={notes} onClick={onNotes} title="칸 설명을 그림에 보이기">칸 설명</button>
          <button type="button" aria-pressed={boxing} onClick={() => setBoxing(v => !v)} title="빈 곳을 끌어 여러 표를 고르기 (Shift를 누르고 끌어도 돼요)">여러 개 고르기</button>
        </Panel>
      )}
    </ReactFlow>
    </div>
  );
}
