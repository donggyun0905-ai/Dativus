import { useEffect, useRef } from 'react';
import { Compartment, EditorState, StateEffect, StateField, Annotation } from '@codemirror/state';
import { Decoration, EditorView, keymap, lineNumbers, drawSelection, highlightActiveLine, placeholder } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { sql, PostgreSQL, MySQL } from '@codemirror/lang-sql';
import { HighlightStyle, syntaxHighlighting, bracketMatching } from '@codemirror/language';
import { tags as t } from '@lezer/highlight';

const outside = Annotation.define();                    // 그림에서 고친 것이 글에 들어올 때 (되돌려 보내지 않게)
const setMark = StateEffect.define();
const markField = StateField.define({
  create: () => Decoration.none,
  update(marks, tr) {
    let out = marks.map(tr.changes);
    for (const e of tr.effects) {
      if (!e.is(setMark)) continue;
      out = Decoration.none;
      if (e.value && e.value.e > e.value.s) {
        const doc = tr.state.doc, lines = [];
        for (let n = doc.lineAt(Math.min(e.value.s, doc.length)).number, end = doc.lineAt(Math.min(e.value.e, doc.length)).number; n <= end; n++) lines.push(Decoration.line({ class: 'ed-sql-on' }).range(doc.line(n).from));
        out = Decoration.set(lines);
      }
    }
    return out;
  },
  provide: f => EditorView.decorations.from(f),
});
const colors = HighlightStyle.define([
  { tag: t.keyword, color: '#4338ca', fontWeight: '600' }, { tag: t.typeName, color: '#0f766e' }, { tag: t.string, color: '#b45309' }, { tag: t.comment, color: '#6b7280', fontStyle: 'italic' }, { tag: t.number, color: '#b45309' },
]);

/** SQL 글. 원본은 밖에 있고, 여기서 친 것은 onChange로 알린다. onUndo가 없으면 되돌리기를 스스로 한다. onRun: Ctrl+Enter */
export default function SqlPane({ value, dialect, mark, locked, onChange, onCursor, onUndo, onRedo, onRun, hint }) {
  const host = useRef(null), view = useRef(null), calls = useRef({}), lock = useRef(new Compartment());
  useEffect(() => { calls.current = { onChange, onCursor, onUndo, onRedo, onRun }; });

  useEffect(() => {
    const own = (name) => () => { calls.current[name]?.(); return true; };
    view.current = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: value,
        extensions: [
          lock.current.of(EditorState.readOnly.of(false)), lineNumbers(), drawSelection(), highlightActiveLine(), bracketMatching(), markField, syntaxHighlighting(colors), sql({ dialect: dialect === 'mysql' ? MySQL : PostgreSQL }),
          ...(onUndo ? [] : [history()]),
          keymap.of([...(onRun ? [{ key: 'Mod-Enter', run: own('onRun') }] : []), ...(onUndo ? [{ key: 'Mod-z', run: own('onUndo') }, { key: 'Mod-y', run: own('onRedo') }, { key: 'Mod-Shift-z', run: own('onRedo') }] : historyKeymap), ...defaultKeymap]),
          placeholder(hint || 'CREATE TABLE …을 여기에 붙여 넣거나, 그림에서 “+ 표”를 누르세요'),
          EditorView.contentAttributes.of({ 'aria-label': 'SQL', spellcheck: 'false' }),
          EditorView.updateListener.of(u => {
            if (u.docChanged && !u.transactions.some(tr => tr.annotation(outside))) calls.current.onChange(u.state.doc.toString());
            else if (u.selectionSet && u.view.hasFocus) calls.current.onCursor?.(u.state.selection.main.head);
          }),
        ],
      }),
    });
    return () => view.current.destroy();
    // 처음 한 번만 만든다. 값은 아래에서 맞춘다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dialect]);

  useEffect(() => {                                        // 달라진 가운데 부분만 바꿔서 커서와 스크롤을 지킨다
    const v = view.current, old = v.state.doc.toString();
    if (old === value) return;
    let a = 0, b = 0;
    while (a < old.length && a < value.length && old[a] === value[a]) a++;
    while (b < old.length - a && b < value.length - a && old[old.length - 1 - b] === value[value.length - 1 - b]) b++;
    v.dispatch({ changes: { from: a, to: old.length - b, insert: value.slice(a, value.length - b) }, annotations: outside.of(true) });
  }, [value]);

  useEffect(() => { view.current.dispatch({ effects: lock.current.reconfigure(EditorState.readOnly.of(!!locked)) }); }, [locked, dialect]);

  useEffect(() => {
    const v = view.current;
    v.dispatch({ effects: [setMark.of(mark), ...(mark && !v.hasFocus ? [EditorView.scrollIntoView(Math.min(mark.s, v.state.doc.length), { y: 'start', yMargin: 40 })] : [])] });
  }, [mark, value]);

  return <div className="ed-sql" ref={host} />;
}
