import { useCallback, useEffect, useRef, useState } from 'react';
import { getPipe, savePipe } from '../api/pipeDocs';
import * as H from '../utils/erdHistory';

/** 파이프라인 그림 하나: 되돌리기와 자동 저장 */
export function usePipeDoc(id) {
  const [hist, setHist] = useState(null), [title, setTitle] = useState(''), [status, setStatus] = useState('loading'), [notice, setNotice] = useState(null);
  const version = useRef(0), latest = useRef(null), sent = useRef(''), theirs = useRef(null), busy = useRef(false);
  const load = useCallback((d) => { version.current = d.version; sent.current = JSON.stringify([d.title, d.doc]); setTitle(d.title); setHist(H.start({ doc: d.doc })); setStatus('saved'); }, []);
  useEffect(() => {
    let gone = false;
    getPipe(id).then(d => { if (!gone) load(d); }).catch(e => { if (!gone) setStatus(e.status === 404 || e.status === 422 ? 'missing' : 'offline'); });
    return () => { gone = true; };
  }, [id, load]);
  const doc = hist?.now.doc;

  const push = useCallback(async (force) => {
    const cur = latest.current;
    if (!cur || busy.current) return;
    const key = JSON.stringify([cur.title, cur.doc]);
    if (key === sent.current && !force) return;
    busy.current = true;
    setStatus('saving');
    try {
      version.current = (await savePipe(id, { ...cur, version: version.current })).version;
      sent.current = key;
      setStatus(JSON.stringify([latest.current.title, latest.current.doc]) === key ? 'saved' : 'dirty');
    } catch (e) {
      if (e.status === 409 && e.now) { theirs.current = e.now; setStatus('conflict'); } else setStatus(e.status === 404 ? 'missing' : 'offline');
    } finally { busy.current = false; }
  }, [id]);
  useEffect(() => {
    if (!doc) return undefined;
    latest.current = { title, doc };
    if (JSON.stringify([title, doc]) === sent.current) { setStatus(s => (s === 'dirty' ? 'saved' : s)); return undefined; }
    setStatus(s => (s === 'conflict' || s === 'missing' ? s : 'dirty'));
    const timer = setTimeout(() => { if (status !== 'conflict') push(); }, status === 'offline' ? 6000 : 1200);
    return () => clearTimeout(timer);
  }, [doc, title, status, push]);
  useEffect(() => {
    const ask = (e) => { if (['dirty', 'saving', 'offline', 'conflict'].includes(status)) { push(); e.preventDefault(); } };
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [status, push]);
  useEffect(() => { const t = setTimeout(() => setHist(h => (h ? H.seal(h) : h)), 900); return () => clearTimeout(t); }, [doc]);

  return {
    doc, title, setTitle, status, notice, say: useCallback((text, bad = false) => setNotice(text ? { text, bad, at: Date.now() } : null), []), retry: () => push(true),
    settle: (mine) => { if (mine) { version.current = theirs.current.version; setStatus('dirty'); push(true); } else load(theirs.current); },
    edit: useCallback((fn, tag) => setHist(h => H.commit(h, { doc: fn(h.now.doc) }, tag)), []),
    undo: () => setHist(H.undo), redo: () => setHist(H.redo), canUndo: !!hist?.past.length, canRedo: !!hist?.next.length,
  };
}
