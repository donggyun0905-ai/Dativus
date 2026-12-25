import { memo } from 'react';
import { Handle, Position } from '@xyflow/react';

/** 그림 속 표 하나. 칸마다 양쪽에 잇는 점이 있고, 끌어서 다른 표에 놓으면 관계가 된다 */
function TableNode({ id, data, selected }) {
  const { table, picked, pickedColumn, dim, fresh, notes, color, onPick, onAdd } = data;
  const dots = (key) => (
    <>
      <Handle type="source" id={`l:${key}`} position={Position.Left} className="ed-dot" />
      <Handle type="source" id={`r:${key}`} position={Position.Right} className="ed-dot" />
    </>
  );
  return (
    <div className={`ed-node${picked ? ' picked' : ''}${dim ? ' dim' : ''}${fresh ? ' fresh' : ''}${selected && data.many ? ' chosen' : ''}`}>
      <div className="ed-node-head" style={color ? { background: color } : undefined} onClick={() => onPick(id)}>{table.name}{data.mark && <em style={{ background: data.mark.color }} title={`점검할 것 ${data.mark.count}개`}>{data.mark.count}</em>}{dots('')}</div>
      {table.note && <p className="ed-node-note" title={table.note} onClick={() => onPick(id)}>{table.note}</p>}
      {table.columns.map(c => (
        <div key={c.name} className={`ed-node-row${pickedColumn === c.name ? ' on' : ''}${fresh === 'all' || fresh?.includes(c.name) ? ' fresh' : ''}${notes && c.note ? ' noted' : ''}`} onClick={() => onPick(id, c.name)} title={c.note || undefined}>
          <i className={c.pk ? 'pk' : c.fk ? 'fk' : ''}>{c.pk ? '키' : c.fk ? '↗' : ''}</i>
          <span className={c.notnull || c.pk ? 'must' : ''}>{c.name}</span>
          <small>{c.type}</small>
          {notes && c.note && <em>{c.note}</em>}
          {dots(c.name)}
        </div>
      ))}
      <button className="ed-node-add nodrag" disabled={!onAdd} onClick={() => onAdd(id)} aria-label={`${table.name}에 칸 추가`}>+ 칸</button>
    </div>
  );
}
export default memo(TableNode);
