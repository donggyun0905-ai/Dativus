import { useCallback, useEffect, useMemo, useRef } from 'react';
import { ReactFlow, Background, Controls, ConnectionMode, MiniMap, useNodesState, useReactFlow } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import TableNode from './TableNode';
import { NODE_W } from '../../utils/erdPlace';

const nodeTypes = { table: TableNode };
const handleColumn = (h) => (h ? h.slice(2) : '');

export default function ErdCanvas({ model, spots, picked, onPick, onAdd, onMove, onLink, fitKey, look, marks, fresh }) {
  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const flow = useReactFlow();
  const dragging = useRef(false), spotsNow = useRef(spots);
  useEffect(() => { spotsNow.current = spots; });

  const near = useMemo(() => {
    if (!picked.table || model.tables.length < 9) return null;      // 표가 몇 개 없으면 흐리게 할 까닭이 없다
    const out = new Set([picked.table]);
    model.relations.forEach(r => { if (r.from === picked.table) out.add(r.to); if (r.to === picked.table) out.add(r.from); });
    return out;
  }, [picked.table, model]);

  useEffect(() => {
    if (dragging.current) return;
    setNodes(old => model.tables.map(t => ({
      ...(old.find(n => n.id === t.name) || {}), id: t.name, type: 'table', position: spots[t.name] || { x: 0, y: 0 }, width: NODE_W,
      data: { table: t, picked: picked.table === t.name, pickedColumn: picked.table === t.name ? picked.column : '', dim: fresh ? !fresh[t.name] : !!near && !near.has(t.name), mark: marks[t.name], fresh: fresh?.[t.name], onPick, onAdd },
    })));
  }, [model, spots, picked, near, marks, fresh, onPick, onAdd, setNodes]);

  useEffect(() => { const t = setTimeout(() => flow.fitView({ padding: 0.15, maxZoom: 1, duration: 200 }), 60); return () => clearTimeout(t); }, [fitKey, flow]);

  useEffect(() => {                                        // 목록에서 고른 표로 찾아가기
    const p = look?.table && spotsNow.current[look.table];
    if (p) flow.setCenter(p.x + NODE_W / 2, p.y + 120, { zoom: 0.9, duration: 250 });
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
    <ReactFlow
      nodes={nodes} edges={edges} nodeTypes={nodeTypes} onNodesChange={onNodesChange} connectionMode={ConnectionMode.Loose} connectionRadius={14}
      onNodeDragStart={() => { dragging.current = true; }}
      onNodeDragStop={(_, _node, moved) => { dragging.current = false; onMove(Object.fromEntries(moved.map(n => [n.id, { x: Math.round(n.position.x), y: Math.round(n.position.y) }]))); }}
      onConnectEnd={onConnectEnd} onEdgeClick={(_, e) => onPick('', '', e.id)} onPaneClick={() => onPick('')}
      nodesDraggable={!fresh} nodesConnectable={!fresh} deleteKeyCode={null} minZoom={0.1} maxZoom={1.6} zoomOnDoubleClick={false} elementsSelectable={false}
    >
      <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true">
        <defs>
          <marker id="erd-many" viewBox="0 0 14 14" markerWidth="14" markerHeight="14" refX="1" refY="7" orient="auto" markerUnits="userSpaceOnUse"><path d="M1 1 L12 7 L1 13" fill="none" stroke="#7c8798" strokeWidth="1.5" /></marker>
          <marker id="erd-one" viewBox="0 0 14 14" markerWidth="14" markerHeight="14" refX="12" refY="7" orient="auto" markerUnits="userSpaceOnUse"><path d="M6 1 V13" fill="none" stroke="#7c8798" strokeWidth="1.5" /></marker>
        </defs>
      </svg>
      <Background gap={22} color="#d6dae3" />
      <Controls showInteractive={false} fitViewOptions={{ padding: 0.15, maxZoom: 1 }} />
      {model.tables.length > 12 && <MiniMap pannable zoomable nodeColor="#312e81" />}
    </ReactFlow>
  );
}
