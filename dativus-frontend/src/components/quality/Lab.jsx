import { useMemo, useState } from 'react';
import useRun from '../../hooks/useRun';
import Failed from './Failed';

const mix = (l) => { const a = [...l]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
/** 사고 하나를 숨기고, 원인과 할 일을 넷 가운데서 고르게 한다. 아직 못 맞힌 사고부터 */
const newCase = (list, tries, last) => {
  const other = list.filter(i => i.id !== last), fresh = other.filter(i => !tries[`dq:${i.id}`]?.solved), pick = mix(fresh.length ? fresh : other)[0], wrong = mix(list.filter(i => i !== pick)).slice(0, 3);
  return { pick, what: mix([pick, ...wrong]), todo: mix([pick, ...wrong]) };
};

function Alarms({ out, checks, hide }) {
  const rows = out.results.map((r, i) => ({ c: checks[i], ok: r.rows[0][1], said: r.rows[0][2] })), bad = rows.filter(r => !r.ok);
  return (
    <>
      <div className={`gym-verdict ${bad.length ? 'no' : 'ok'}`} role="status"><b>{bad.length ? `검사 ${rows.length}개 가운데 ${bad.length}개가 울렸어요` : '아무 검사도 울리지 않았어요'}</b>{!bad.length && !hide && <p>켜 둔 검사로는 이 사고를 못 찾아요. “검사 고르기”에서 꺼 둔 것을 켜 보세요.</p>}</div>
      <ul className="dq-alarms">{[...bad, ...rows.filter(r => r.ok)].map(r => <li key={r.c.id} className={r.ok ? 'ok' : 'bad'}><i role="img" aria-label={r.ok ? '괜찮음' : '울림'}>{r.ok ? '✓' : '!'}</i><b>{r.c.title}</b><span>{r.said}</span>{!r.ok && r.c.stop && <em>뒤의 작업을 멈춤</em>}</li>)}</ul>
    </>
  );
}

function Pick({ name, options, right, show, onDone }) {
  const [got, setGot] = useState(null), done = got !== null;
  return (
    <section><h3>{name}</h3>
      <ol className="quiz-options">{options.map((o, k) => <li key={o.id}><button disabled={done} className={done && o === right ? 'right' : o === got ? 'wrong' : ''} onClick={() => { setGot(o); onDone(o); }}><i>{k + 1}</i><span>{o[show]}</span></button></li>)}</ol>
      {done && <p role="status"><b>{got === right ? '맞았어요.' : '아쉬워요.'}</b> {show === 'title' ? right.cause : ''}</p>}
    </section>
  );
}

function Quiz({ now, lab, day, checks, ask, ready, onKeep, onNext, onStop, solved, total }) {
  const steps = useMemo(() => lab([now.pick], [day], checks), [lab, now, day, checks]), out = useRun(steps, ask, ready), [first, setFirst] = useState(null), [second, setSecond] = useState(null);
  return (
    <>
      <div className="mart-ask"><h2>아침에 이런 알림이 왔어요. 무슨 일일까요?</h2><span>{total}가지 가운데 {solved}가지 맞힘</span><button onClick={onStop}>그만하기</button></div>
      {!out && <p>사고를 내고 검사를 돌리는 중…</p>}{out?.error && <Failed out={out} checks={checks} />}
      {out?.results && <><Alarms out={out} checks={checks} hide />
        <Pick name="무슨 사고일까요" options={now.what} right={now.pick} show="title" onDone={setFirst} />
        {first && <Pick name="가장 먼저 무엇을 할까요" options={now.todo} right={now.pick} show="first" onDone={o => { setSecond(o); onKeep(now.pick, `${first.title} / ${o.first}`, first === now.pick && o === now.pick); }} />}
        {second && <p><button className="ed-main" onClick={onNext}>다음 사고</button></p>}</>}
    </>
  );
}

export default function Lab({ lab, incidents, checks, all, day, ask, ready, tries, onKeep }) {
  const [id, setId] = useState(incidents[0]?.id), [quiz, setQuiz] = useState(null), now = incidents.find(i => i.id === id) || incidents[0], on = useMemo(() => checks.filter(c => c.on), [checks]);
  const steps = useMemo(() => (now && on.length && !quiz ? lab([now], [day], on) : null), [lab, now, on, day, quiz]), out = useRun(steps, ask, ready), solved = incidents.filter(i => tries[`dq:${i.id}`]?.solved).length;
  if (!now) return <p>이 표로는 사고를 내 볼 수 없어요.</p>;
  if (quiz) return <Quiz key={quiz.n} now={quiz.now} lab={lab} day={day} checks={all} ask={ask} ready={ready} onKeep={onKeep} solved={solved} total={incidents.length} onStop={() => setQuiz(null)} onNext={() => setQuiz({ n: quiz.n + 1, now: newCase(incidents, tries, quiz.now.pick.id) })} />;
  return (
    <>
      <div className="mart-ask"><h2>사고를 내 보세요</h2><button className="ed-main" onClick={() => setQuiz({ n: 0, now: newCase(incidents, tries, '') })}>사고 맞히기</button><span>{incidents.length}가지 가운데 {solved}가지 맞힘</span></div>
      <div className="dq-incidents" role="group" aria-label="사고">{incidents.map(i => <button key={i.id} aria-pressed={i === now} onClick={() => setId(i.id)}>{i.title}</button>)}</div>
      <div className="dq-story"><p><b>흔한 원인</b> {now.cause}</p><p><b>먼저 할 일</b> {now.first}</p></div>
      {!on.length && <p>켜 둔 검사가 없어요. “검사 고르기”에서 하나 이상 켜 주세요.</p>}
      {on.length > 0 && !out && <p>사고를 내고 검사를 돌리는 중…</p>}{out?.error && <Failed out={out} checks={on} />}
      {out?.results && <Alarms out={out} checks={on} />}
    </>
  );
}
