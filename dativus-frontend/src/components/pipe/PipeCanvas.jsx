import { memo, useCallback, useEffect, useMemo, useRef } from 'react';
import { Background, Controls, Handle, MarkerType, Position, ReactFlow, useNodesState, useReactFlow } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { KINDS, brief } from '../../utils/pipe';

export const BOX_W = 236;
const ROOM = { top: '8%', right: '6%', bottom: '8%', left: '6%' };
const tint = { 가져오기: '#155e75', 다듬기: '#4338ca', 지키기: '#9a3412', 저장: '#166534' };

const Step = memo(function Step({ id, data }) {
  const { node, info, count, mark, stopped, picked, onPick } = data, k = KINDS[node.kind], line = brief(node);
  return (
    <div className={`pp-node${picked ? ' picked' : ''}${info.errors.length ? ' bad' : ''}`} onClick={() => onPick(id)}>
      {k.inputs.map((p, i) => <Handle key={p} type="target" id={p} position={Position.Left} className="pp-dot" style={{ top: k.inputs.length > 1 ? `${30 + i * 40}%` : '50%' }} />)}
      {mark && <em style={{ background: mark.color }} title={`점검할 것 ${mark.count}개`}>{mark.count}</em>}
      <p className="pp-kind" style={{ color: tint[k.group] }}>{k.name}</p>
      <p className="pp-name">{node.name || line || k.hint}</p>
      {node.name && line && <p className="pp-line">{line}</p>}
      <p className={`pp-foot${info.errors.length || stopped ? ' bad' : ''}`}>{stopped ? '예시가 여기서 멈춰요' : info.errors.length ? info.errors[0] : !info.ready ? '앞 상자를 먼저 고쳐 주세요' : count ? <><b>{count.seen === count.rows.length ? `${count.rows.length}줄` : `${count.seen}줄 → ${count.rows.length}줄`}</b> · {info.cols.length}칸</> : node.kind === 'save' ? '준비됨' : `${info.cols.length}칸이 나가요`}</p>
      {node.kind !== 'save' && <Handle type="source" id="out" position={Position.Right} className="pp-dot" />}
    </div>
  );
});
const nodeTypes = { step: Step };

export default function PipeCanvas({ doc, at, counts, marks, stopped, picked, onPick, onMove, onLink, look, centerRef }) {
  const [nodes, setNodes, onNodesChange] = useNodesState([]), flow = useReactFlow(), dragging = useRef(false), host = useRef(null), docNow = useRef(doc);
  useEffect(() => { docNow.current = doc; });
  useEffect(() => { centerRef.current = () => { const r = host.current.getBoundingClientRect(); return flow.screenToFlowPosition({ x: r.left + r.width / 2 - BOX_W / 2, y: r.top + r.height / 3 }); }; }, [centerRef, flow]);
  useEffect(() => {
    if (dragging.current) return;
    setNodes(old => doc.nodes.map(n => ({ ...(old.find(o => o.id === n.id) || {}), id: n.id, type: 'step', position: { x: n.x, y: n.y }, width: BOX_W, data: { node: n, info: at[n.id], count: counts?.[n.id], mark: marks[n.id], stopped: stopped === n.id, picked: picked === n.id, onPick } })));
  }, [doc.nodes, at, counts, marks, stopped, picked, onPick, setNodes]);
  useEffect(() => { const t = setTimeout(() => flow.fitView({ padding: ROOM, maxZoom: 1 }), 60); return () => clearTimeout(t); }, [flow]);
  useEffect(() => {                                        // 새 상자나 고른 상자가 화면 밖이면 찾아간다
    if (!look) return undefined;
    const t = setTimeout(() => {
      if (look.all) { flow.fitView({ padding: ROOM, maxZoom: 1, duration: 250 }); return; }
      const n = docNow.current.nodes.find(x => x.id === look.id), r = host.current?.getBoundingClientRect();
      if (!n || !r) return;
      const a = flow.flowToScreenPosition({ x: n.x, y: n.y }), b = flow.flowToScreenPosition({ x: n.x + BOX_W, y: n.y + 120 });
      if (a.x < r.left + 10 || b.x > r.right - 10 || a.y < r.top + 10 || b.y > r.bottom - 10) flow.fitView({ padding: ROOM, maxZoom: 1, duration: 250 });
    }, 60);
    return () => clearTimeout(t);
  }, [look, flow]);
  const edges = useMemo(() => doc.edges.map(e => { const on = picked === e.from || picked === e.to, c = on ? '#4f46e5' : '#7c8798'; return { id: `${e.to}:${e.port}`, source: e.from, target: e.to, sourceHandle: 'out', targetHandle: e.port, type: 'smoothstep', style: { stroke: c, strokeWidth: on ? 2.4 : 1.6 }, markerEnd: { type: MarkerType.ArrowClosed, color: c } }; }), [doc.edges, picked]);
  const onConnectEnd = useCallback((event, state) => {      // 점이 아니라 상자 아무 데나 놓아도 이어지게
    if (!state?.fromNode) return;
    const p = 'changedTouches' in event ? event.changedTouches[0] : event, over = state.toNode?.id || document.elementFromPoint(p.clientX, p.clientY)?.closest?.('.react-flow__node')?.getAttribute('data-id');
    if (!over || over === state.fromNode.id) return;
    const back = state.fromHandle?.type === 'target', port = back ? state.fromHandle.id : state.toHandle?.type === 'target' ? state.toHandle.id : '';
    if (back) onLink(over, state.fromNode.id, port); else onLink(state.fromNode.id, over, port);
  }, [onLink]);
  return (
    <div className="ed-flow" ref={host}>
      <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} onNodesChange={onNodesChange} onConnectEnd={onConnectEnd} connectionRadius={18} onPaneClick={() => onPick('')}
        onNodeDragStart={() => { dragging.current = true; }} onNodeDragStop={(_, _n, moved) => { dragging.current = false; onMove(Object.fromEntries(moved.map(n => [n.id, { x: Math.round(n.position.x), y: Math.round(n.position.y) }]))); }}
        deleteKeyCode={null} elementsSelectable={false} nodesFocusable={false} edgesFocusable={false} minZoom={0.15} maxZoom={1.6} zoomOnDoubleClick={false}>
        <Background gap={22} color="#d6dae3" />
        <Controls showInteractive={false} fitViewOptions={{ padding: ROOM, maxZoom: 1 }} />
      </ReactFlow>
    </div>
  );
}
