import { useState } from 'react';
import { fileName, toMarkdown, toXlsx } from '../../utils/erdExport';
import { toPng } from '../../utils/erdPicture';

const KINDS = [['png', '그림 (PNG)', '발표 자료나 메신저에'], ['xlsx', '표 정의서 (엑셀)', '팀이나 회사에 내는 문서로'], ['md', '문서 (마크다운)', 'GitHub README, 노션에'], ['sql', 'SQL 파일', '실제 DB나 다른 도구에']];

function save(blob, name) {
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/** 내보내기. 파일은 브라우저 안에서 만들고 어디로도 보내지 않는다 */
export default function ExportMenu({ title, sql, model, spots, extra, notes, broken, disabled, onCopy, say }) {
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false);
  const make = async (kind) => {
    setOpen(false);
    if (kind === 'copy') { onCopy(); return; }
    if (!sql.trim()) { say('아직 내보낼 표가 없어요.', true); return; }
    if (kind !== 'sql' && broken) { say('SQL이 덜 쓰여 있어요. 왼쪽 SQL을 마저 고친 뒤 내보내 주세요.', true); return; }
    setBusy(true);
    try {
      const blob = kind === 'png' ? await toPng({ title, model, spots, extra, notes })
        : kind === 'xlsx' ? new Blob([toXlsx(title, sql, extra)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
          : new Blob([kind === 'md' ? toMarkdown(title, sql, extra) : sql], { type: 'text/plain;charset=utf-8' });
      save(blob, fileName(title, kind));
      say(`${fileName(title, kind)} 파일로 내보냈어요.${kind === 'sql' && (extra.memos.length || extra.groups.length) ? ' 메모와 묶음은 SQL에 들어가지 않아요.' : ''}`);
    } catch (e) {
      console.error(e);
      say(kind === 'png' && !model.tables.length ? '아직 내보낼 표가 없어요.' : '파일을 만들지 못했어요. 다른 형식으로 해 보세요.', true);
    } finally { setBusy(false); }
  };
  return (
    <div className="ed-export" onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }} onKeyDown={e => { if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false); } }}>
      <button type="button" disabled={disabled || busy} aria-expanded={open} aria-haspopup="true" onClick={() => setOpen(v => !v)}>{busy ? '만드는 중…' : '내보내기'}</button>
      {open && <div className="ed-kinds">{[...KINDS, ['copy', 'SQL 복사', '바로 붙여 넣기']].map(([k, name, use]) => <button key={k} type="button" onClick={() => make(k)}><b>{name}</b><small>{use}</small></button>)}</div>}
    </div>
  );
}
