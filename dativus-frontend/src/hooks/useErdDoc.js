import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { getErd, saveErd } from '../api/erdDocs';
import { readDdl } from '../utils/ddlRead';
import { EditError, toModel, tuckLate } from '../utils/ddlEdit';
import { placeTables, spotKey } from '../utils/erdPlace';
import { renamed, tidy } from '../utils/erdTidy';
import * as H from '../utils/erdHistory';

const SAVE_AFTER = 1200;

/** 편집 화면의 ERD 하나: 원본 SQL, 읽은 모양, 되돌리기, 자동 저장 */
export function useErdDoc(id, notes) {
  const [hist, setHist] = useState(null);
  const [title, setTitle] = useState('');
  const [ignored, setIgnored] = useState([]);              // 점검에서 "넘어가기"를 누른 것
  const [status, setStatus] = useState('loading');       // loading | saved | dirty | saving | offline | conflict | missing
  const [notice, setNotice] = useState(null);            // {text, bad}
  const version = useRef(0), latest = useRef(null), sent = useRef(''), theirs = useRef(null), busy = useRef(false);

  const load = useCallback((doc) => {
    version.current = doc.version;
    const extra = tidy(doc.extra);
    sent.current = JSON.stringify([doc.title, doc.sql, doc.layout, doc.ignored || [], extra]);
    setTitle(doc.title);
    setIgnored(doc.ignored || []);
    setHist(H.start({ sql: doc.sql, spots: doc.layout || {}, extra }));
    setStatus('saved');
  }, []);

  useEffect(() => {
    let gone = false;
    getErd(id).then(d => { if (!gone) load(d); }).catch(e => { if (!gone) setStatus(e.status === 404 || e.status === 422 ? 'missing' : 'offline'); });
    return () => { gone = true; };
  }, [id, load]);

  const now = hist?.now;
  const calm = useDeferredValue(now?.sql);              // 큰 SQL에서도 글자 치기가 먼저다. 그림은 한숨 뒤에
  const doc = useMemo(() => (calm === undefined ? null : readDdl(calm)), [calm]);
  const read = useMemo(() => (doc ? toModel(doc) : null), [doc]);
  // 쓰다 만 SQL이면 마지막으로 읽힌 그림을 그대로 둔다
  const [good, setGood] = useState(null);
  if (read && !read.errors.length && good !== read) setGood(read);
  const model = read && !read.errors.length ? read : good || read;
  const spots = useMemo(() => (model && now ? placeTables(model, now.spots, notes) : {}), [model, now, notes]);

  // ── 저장 ──
  const push = useCallback(async (force) => {
    const cur = latest.current;
    if (!cur || busy.current) return;
    const flat = (d) => JSON.stringify([d.title, d.sql, d.layout, d.ignored, d.extra]), key = flat(cur);
    if (key === sent.current && !force) return;
    busy.current = true;
    setStatus('saving');
    try {
      const saved = await saveErd(id, { ...cur, version: version.current });
      version.current = saved.version;
      sent.current = key;
      setStatus(flat(latest.current) === key ? 'saved' : 'dirty');
    } catch (e) {
      if (e.status === 409 && e.now) { theirs.current = e.now; setStatus('conflict'); } else setStatus(e.status === 404 ? 'missing' : 'offline');
    } finally { busy.current = false; }
  }, [id]);

  useEffect(() => {
    if (!now) return undefined;
    latest.current = { title, sql: now.sql, layout: now.spots, ignored, extra: now.extra };
    if (JSON.stringify([title, now.sql, now.spots, ignored, now.extra]) === sent.current) { setStatus(s => (s === 'dirty' ? 'saved' : s)); return undefined; }
    setStatus(s => (s === 'conflict' || s === 'missing' ? s : 'dirty'));
    const timer = setTimeout(() => { if (status !== 'conflict') push(); }, status === 'offline' ? 6000 : SAVE_AFTER);
    return () => clearTimeout(timer);
  }, [now, title, ignored, status, push]);

  useEffect(() => {                                       // 저장 안 된 채 닫으려 하면 묻는다
    const ask = (e) => { if (['dirty', 'saving', 'offline', 'conflict'].includes(status)) { push(); e.preventDefault(); } };
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [status, push]);

  const settle = useCallback((mine) => {
    if (mine) { version.current = theirs.current.version; setStatus('dirty'); push(true); } else load(theirs.current);
  }, [load, push]);

  // ── 고치기 ──
  const say = useCallback((text, bad = false) => setNotice(text ? { text, bad, at: Date.now() } : null), []);
  const setSql = useCallback((sql) => setHist(h => H.commit(h, { ...h.now, sql }, 'type')), []);
  useEffect(() => { const t = setTimeout(() => setHist(h => (h ? H.seal(h) : h)), 900); return () => clearTimeout(t); }, [now]);

  /** 그림에서 한 고침: fn(sql) → {sql, note}. 자리도 함께 바꾸려면 move(spots) → spots. 이름이 바뀐 표는 names: [[옛, 새]]. 성공하면 결과를 돌려준다 */
  const edit = useCallback((fn, move, names = []) => {
    if (readDdl(now.sql).errors.length) { say('SQL이 덜 쓰여 있어서 그림에서는 고칠 수 없어요. 왼쪽 SQL을 먼저 마저 고쳐 주세요.', true); return null; }
    try {
      const whole = tuckLate(now.sql), out = fn(whole);
      if (whole !== now.sql && !out.note) out.note = 'ALTER TABLE로 더한 칸을 표 안으로 옮겨 적고 고쳤어요.';
      const base = Object.fromEntries(Object.entries(spots).map(([n, p]) => [spotKey(n), p]));      // 지금 보이는 자리를 굳혀서, 고친 뒤에 다른 표가 움직이지 않게
      setHist(h => H.commit(h, { sql: out.sql, spots: move ? move(base) : base, extra: names.reduce((x, [a, b]) => renamed(x, a, b), h.now.extra) }));
      say(out.note || '');
      return out;
    } catch (e) {
      if (!(e instanceof EditError)) throw e;
      say(e.message, true);
      return null;
    }
  }, [now, spots, say]);
  /** 메모·묶음을 고친다. tag가 같으면 한 번에 되돌려진다 */
  const setExtra = useCallback((fn, tag) => setHist(h => H.commit(h, { ...h.now, extra: fn(h.now.extra) }, tag)), []);
  /** 옛 모습으로. 되돌리기 한 번으로 돌아올 수 있다 */
  const restore = useCallback((old) => setHist(h => H.commit(h, { sql: old.sql, spots: old.layout || {}, extra: tidy(old.extra) })), []);
  const moveTo = useCallback((change, memos) => setHist(h => H.commit(h, { ...h.now, extra: memos ? { ...h.now.extra, memos: h.now.extra.memos.map(m => (memos[m.id] ? { ...m, ...memos[m.id] } : m)) } : h.now.extra, spots: { ...Object.fromEntries(Object.entries(spots).map(([n, p]) => [spotKey(n), p])), ...change } })), [spots]);

  return {
    ready: !!now && !!model, sql: now?.sql ?? '', model, spots, errors: read?.errors || [], title, setTitle, ignored, setIgnored, status, settle, retry: () => push(true), notice, say,
    extra: now?.extra, setExtra, setSql, edit, moveTo, restore, undo: () => setHist(H.undo), redo: () => setHist(H.redo), canUndo: !!hist?.past.length, canRedo: !!hist?.next.length,
  };
}
