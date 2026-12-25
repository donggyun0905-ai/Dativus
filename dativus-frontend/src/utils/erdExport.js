// 표 정의서: 엑셀(.xlsx)과 마크다운(.md). 순수 함수. 그림(PNG)은 erdPicture.js.
import { readDdl, same } from './ddlRead.js';
import { toModel } from './ddlEdit.js';
import { groupOf } from './erdTidy.js';
import { zip } from './zip.js';

/** SQL → 정의서에 쓸 내용 */
export function describe(sql, extra) {
  const doc = readDdl(sql), model = toModel(doc);
  return model.tables.map((t, i) => {
    const raw = doc.tables[i], flat = (s, e) => sql.slice(s, e).replace(/--[^\n]*/g, ' ').replace(/\s+/g, ' ').replace(/;$/, '').trim();
    const single = (con) => con.cols.length === 1 && ['pk', 'unique', 'fk'].includes(con.type);          // 칸 줄에 이미 적힌 것
    return {
      name: t.name, note: t.note, group: groupOf(extra, t.name)?.name || '',
      columns: t.columns.map(c => ({ ...c, notnull: c.notnull || c.pk })),
      to: [...new Set(model.relations.filter(r => r.from === t.name).map(r => r.to))],
      rules: [
        ...raw.constraints.filter(x => !single(x.con)).map(x => flat(x.s, x.e)),
        ...doc.alters.filter(a => same(a.table, t.name)).flatMap(a => a.adds.filter(p => p.con && !single(p.con)).map(p => flat(p.toks[0].s, p.toks.at(-1).e))),
        ...doc.indexes.filter(x => same(x.table, t.name)).map(x => flat(x.s, x.e)),
      ],
    };
  });
}

export const fileName = (title, ext) => `${String(title || '').replace(/[\\/:*?"<>|\p{Cc}]/gu, ' ').replace(/\s+/g, ' ').replace(/^[ .]+|[ .]+$/g, '').slice(0, 60) || 'ERD'}.${ext}`;

// ── 마크다운 ────────────────────────────────────────────────

/** GitHub이 그림으로 보여 주는 ERD */
export function mermaid(tables) {
  const q = (n) => (/^[A-Za-z][A-Za-z0-9_]*$/.test(n) ? n : `"${n.replace(/["\n]/g, "'")}"`);
  const type = (s) => s.replace(/\(.*?\)/g, '').trim().replace(/[^\p{L}\p{N}_]+/gu, '_').replace(/^[^\p{L}]+|_+$/gu, '') || 'type', name = (s) => s.replace(/[^\p{L}\p{N}_]+/gu, '_').replace(/^(?=\p{N})/u, '_');
  const has = new Set(tables.map(t => t.name)), out = ['erDiagram'];
  for (const t of tables) for (const c of t.columns) if (c.fk && has.has(c.fk)) out.push(`  ${q(c.fk)} ${c.notnull ? '||' : '|o'}--${c.unique || (c.pk && t.columns.filter(x => x.pk).length === 1) ? 'o|' : 'o{'} ${q(t.name)} : "${c.name.replace(/"/g, "'")}"`);
  for (const t of tables) {
    out.push(`  ${q(t.name)} {`);
    for (const c of t.columns) {
      const keys = [c.pk && 'PK', c.fk && 'FK', c.unique && !c.pk && 'UK'].filter(Boolean).join(', '), note = c.note.replace(/["\n]/g, "'");
      out.push(`    ${type(c.type)} ${name(c.name)}${keys ? ` ${keys}` : ''}${note ? ` "${note}"` : ''}`);
    }
    out.push('  }');
  }
  return out.join('\n');
}

export function toMarkdown(title, sql, extra) {
  const tables = describe(sql, extra), text = (s) => String(s ?? '').replace(/\s*\n\s*/g, ' ').replace(/([\\|*_<>`[\]])/g, '\\$1'), code = (s) => { const v = String(s).replace(/\s+/g, ' ').replace(/\|/g, '\\|'), f = v.includes('`') ? '``' : '`'; return v ? `${f}${f === '``' ? ' ' : ''}${v}${f === '``' ? ' ' : ''}${f}` : ''; };
  const row = (cells) => `| ${cells.join(' | ')} |`, table = (head, rows) => [row(head), row(head.map(() => '---')), ...rows.map(row)].join('\n');
  const grouped = tables.some(t => t.group), out = [`# ${text(title)}`, `표 ${tables.length}개 · 관계 ${tables.reduce((n, t) => n + t.columns.filter(c => c.fk).length, 0)}개`];
  if (!tables.length) return `${out.join('\n\n')}\n`;
  out.push('## 그림', `\`\`\`mermaid\n${mermaid(tables)}\n\`\`\``, '## 표 목록');
  out.push(table(['표', '설명', ...(grouped ? ['묶음'] : []), '칸', '가리키는 표'], tables.map(t => [code(t.name), text(t.note), ...(grouped ? [text(t.group)] : []), t.columns.length, t.to.map(code).join(', ')])));
  for (const t of tables) {
    out.push(`## ${text(t.name)}`);
    if (t.note) out.push(text(t.note));
    out.push(table(['칸', '타입', '키', '필수', '유일', '기본값', '가리키는 표', '설명'], t.columns.map(c => [code(c.name), code(c.type), c.pk ? 'PK' : c.fk ? 'FK' : '', c.notnull ? '○' : '', c.unique ? '○' : '', code(c.def), c.fk ? code(c.fk) : '', text(c.note)])));
    if (t.rules.length) out.push(`제약과 인덱스\n\n${t.rules.map(r => `- ${code(r)}`).join('\n')}`);
  }
  if (extra.memos.some(m => m.text.trim())) out.push('## 메모', extra.memos.filter(m => m.text.trim()).map(m => `- ${text(m.text.trim())}`).join('\n'));
  return `${out.join('\n\n')}\n`;
}

// ── 엑셀 ────────────────────────────────────────────────────

const xml = (s) => String(s ?? '').replace(/[^\t\n\r\x20-퟿-�\u{10000}-\u{10FFFF}]/gu, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const letter = (i) => (i > 25 ? letter(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));

/** 시트 이름: 31자까지, 몇몇 글자는 못 쓰고, 대소문자만 달라도 겹친다 */
export function sheetNames(names, taken = []) {
  const used = new Set(['history', ...taken.map(n => n.toLowerCase())]);
  return names.map(n => {
    const base = n.replace(/[[\]:*?/\\]/g, '_').replace(/^'+|'+$/g, '').slice(0, 31) || '표';
    let out = base;
    for (let i = 2; used.has(out.toLowerCase()); i++) { const tail = `_${i}`; out = base.slice(0, 31 - tail.length) + tail; }
    used.add(out.toLowerCase());
    return out;
  });
}

// 셀 모양 번호 (styles의 cellXfs 순서)
const PLAIN = 0, HEAD = 1, BODY = 2, CENTER = 3, TITLE = 4, LINK = 5;

/** rows: [[{v, s}] …] */
function sheet({ rows, widths, links = [], freeze = 0 }) {
  const cell = (c, x, y) => (c === null || c === undefined ? '' : typeof c.v === 'number' ? `<c r="${letter(x)}${y}" s="${c.s}"><v>${c.v}</v></c>` : `<c r="${letter(x)}${y}" s="${c.s}" t="inlineStr"><is><t xml:space="preserve">${xml(c.v)}</t></is></c>`);
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView workbookViewId="0" showGridLines="0">${freeze ? `<pane ySplit="${freeze}" topLeftCell="A${freeze + 1}" activePane="bottomLeft" state="frozen"/>` : ''}</sheetView></sheetViews><cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${rows.map((r, i) => `<row r="${i + 1}">${r.map((c, x) => cell(c, x, i + 1)).join('')}</row>`).join('')}</sheetData>${links.length ? `<hyperlinks>${links.map(l => `<hyperlink ref="${l.at}" location="${xml(`'${l.to.replaceAll("'", "''")}'!A1`)}" display="${xml(l.text)}"/>`).join('')}</hyperlinks>` : ''}<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>`;
}

const EDGE = ['left', 'right', 'top', 'bottom'].map(k => `<${k} style="thin"><color rgb="FFCDD2DC"/></${k}>`).join('');
const xf = (font, fill, border, align) => `<xf numFmtId="0" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"${align}/></xf>`;
const FONT = '<name val="맑은 고딕"/><family val="2"/>';
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="4"><font><sz val="10"/>${FONT}</font><font><b/><sz val="10"/><color rgb="FFFFFFFF"/>${FONT}</font><font><b/><sz val="14"/>${FONT}</font><font><u/><sz val="10"/><color rgb="FF4338CA"/>${FONT}</font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF312E81"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border>${EDGE}<diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="6">${[xf(0, 0, 0, ''), xf(1, 2, 1, ' horizontal="center"'), xf(0, 0, 1, ' wrapText="1"'), xf(0, 0, 1, ' horizontal="center"'), xf(2, 0, 0, ''), xf(3, 0, 1, '')].join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

export function toXlsx(title, sql, extra) {
  const tables = describe(sql, extra), memos = extra.memos.filter(m => m.text.trim()), LIST = '표 목록', MEMO = '메모';
  const names = sheetNames(tables.map(t => t.name), [LIST, MEMO]), at = new Map(tables.map((t, i) => [t.name, names[i]]));
  const c = (v, s = BODY) => ({ v, s }), head = (list) => list.map(v => c(v, HEAD)), O = (on) => c(on ? 'O' : '', CENTER);
  const sheets = [{ name: LIST, rows: [[c(title || 'ERD', TITLE)], [], head(['번호', '표', '설명', '묶음', '칸 수', '가리키는 표']), ...tables.map((t, i) => [c(i + 1, CENTER), c(t.name, LINK), c(t.note), c(t.group), c(t.columns.length, CENTER), c(t.to.join(', '))])],
    widths: [7, 28, 44, 16, 8, 36], freeze: 3, links: tables.map((t, i) => ({ at: `B${i + 4}`, to: names[i], text: t.name })) }];
  tables.forEach((t, i) => {
    const top = 5, links = [{ at: 'H1', to: LIST, text: LIST }];
    t.columns.forEach((x, k) => { if (at.has(x.fk)) links.push({ at: `H${top + 1 + k}`, to: at.get(x.fk), text: x.fk }); });
    sheets.push({ name: names[i], widths: [7, 26, 20, 8, 8, 8, 22, 24, 44], freeze: top, links, rows: [
      [c(t.name, TITLE), ...Array(6).fill(null), c(`← ${LIST}`, LINK)], [c('설명', PLAIN), c(t.note, PLAIN)], [c('묶음', PLAIN), c(t.group, PLAIN)], [],
      head(['번호', '칸', '타입', '키', '필수', '유일', '기본값', '가리키는 표', '설명']),
      ...t.columns.map((x, k) => [c(k + 1, CENTER), c(x.name), c(x.type), c(x.pk ? 'PK' : x.fk ? 'FK' : '', CENTER), O(x.notnull), O(x.unique), c(x.def), c(x.fk, at.has(x.fk) ? LINK : BODY), c(x.note)]),
      ...(t.rules.length ? [[], [c('제약과 인덱스', PLAIN)], ...t.rules.map(r => [null, c(r, PLAIN)])] : []),
    ] });
  });
  if (memos.length) sheets.push({ name: MEMO, widths: [7, 90], freeze: 1, rows: [head(['번호', '메모']), ...memos.map((m, i) => [c(i + 1, CENTER), c(m.text.trim())])] });
  const H = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', PKG = 'http://schemas.openxmlformats.org/package/2006', TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
  return zip([
    { name: '[Content_Types].xml', text: `${H}<Types xmlns="${PKG}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${TYPE}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${TYPE}.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${TYPE}.worksheet+xml"/>`).join('')}</Types>` },
    { name: '_rels/.rels', text: `${H}<Relationships xmlns="${PKG}/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
    { name: 'xl/workbook.xml', text: `${H}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${REL}"><sheets>${sheets.map((s, i) => `<sheet name="${xml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', text: `${H}<Relationships xmlns="${PKG}/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>` },
    { name: 'xl/styles.xml', text: STYLES },
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, text: sheet(s) })),
  ]);
}
