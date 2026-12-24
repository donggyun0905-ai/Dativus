// 설정창 (따로 뜨는 창, index.html#settings). 값의 주인은 Dati 창이다:
// 'settings-hello'로 지금 모습을 달라고 하고, 'settings-state'로 받고, 'settings-set'·'settings-do'로 부탁한다.
import { useEffect, useState } from 'react'
import { call, emitAll, listenAll } from './platform.js'
import { LOOKS } from './character/looks.js'
import './Settings.css'

const TABS = ['일반', '소리와 말투', '알림', '집중과 조사', '기억과 개인정보', '연결과 업데이트']
const set = (k, v) => emitAll('settings-set', { k, v })
const act = (name) => emitAll('settings-do', name)

function Row({ title, hint, children }) {
  return (
    <div className="row">
      <div className="row-text"><div>{title}</div>{hint && <small>{hint}</small>}</div>
      <div className="row-ctl">{children}</div>
    </div>
  )
}
function Toggle({ s, k, title, hint, disabled }) {
  return (
    <Row title={title} hint={hint}>
      <input type="checkbox" role="switch" className="switch" aria-label={title} checked={!!s[k]} disabled={disabled} onChange={(e) => set(k, e.target.checked)} />
    </Row>
  )
}
function Choice({ s, k, title, hint, options }) {
  return (
    <Row title={title} hint={hint}>
      <div className="seg" role="radiogroup" aria-label={title}>
        {options.map(([v, label]) => <button key={v} role="radio" aria-checked={s[k] === v} className={s[k] === v ? 'on' : ''} onClick={() => set(k, v)}>{label}</button>)}
      </div>
    </Row>
  )
}
function Hour({ s, k, label }) {
  return (
    <select aria-label={label} value={s[k]} disabled={!s.quiet} onChange={(e) => set(k, Number(e.target.value))}>
      {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{h}시</option>)}
    </select>
  )
}
/** 되돌릴 수 없는 버튼: 한 번 더 물어본다 */
function Danger({ title, hint, label, ask, disabled, onYes }) {
  const [sure, setSure] = useState(false)
  return (
    <Row title={title} hint={sure ? ask : hint}>
      {sure
        ? <><button className="danger" onClick={() => { setSure(false); onYes() }}>{label}</button><button onClick={() => setSure(false)}>취소</button></>
        : <button disabled={disabled} onClick={() => setSure(true)}>{label}</button>}
    </Row>
  )
}
/** 움직이는 동안은 숫자만 바꾸고, 놓을 때 한 번 보낸다 */
function Volume({ s }) {
  const [v, setV] = useState(s.volume)
  useEffect(() => setV(s.volume), [s.volume])
  const send = () => { if (v !== s.volume) set('volume', v) }
  return (
    <Row title="소리 크기" hint="반응 소리와 읽어 주는 목소리에 같이 적용돼요">
      <input type="range" min="0" max="100" step="5" aria-label="소리 크기" value={v} disabled={s.muted} onChange={(e) => setV(Number(e.target.value))} onPointerUp={send} onKeyUp={send} onBlur={send} />
      <span className="num">{v}</span>
    </Row>
  )
}

export default function Settings() {
  const [tab, setTab] = useState(TABS[0])
  const [st, setSt] = useState(null)         // { settings, autostart, login, server, voiceAvail, update, updating, updateError, counts }
  const [info, setInfo] = useState(null)     // { version, model, browsers }
  const [note, setNote] = useState('')

  useEffect(() => {
    document.title = 'Dati 설정'
    const offs = []
    let alive = true
    const on = (name, fn) => listenAll(name, fn).then((u) => (alive ? offs.push(u) : u()))
    Promise.all([on('settings-state', setSt), on('settings-note', setNote)]).then(() => emitAll('settings-hello'))
    return () => { alive = false; offs.forEach((u) => u()) }
  }, [])
  useEffect(() => {
    if (tab !== '연결과 업데이트') return
    call('about_info').then(setInfo).catch(() => {})
  }, [tab])
  useEffect(() => { if (!note) return; const t = setTimeout(() => setNote(''), 6_000); return () => clearTimeout(t) }, [note])

  if (!st) return <div className="settings loading">Dati에게 물어보는 중...</div>
  const s = st.settings
  const p = { s }
  return (
    <div className="settings">
      <nav aria-label="설정 종류">
        <h1>설정</h1>
        {TABS.map((t) => <button key={t} aria-current={t === tab ? 'page' : undefined} className={t === tab ? 'on' : ''} onClick={() => setTab(t)}>{t}</button>)}
      </nav>
      <main>
        <h2>{tab}</h2>

        {tab === '일반' && <>
          <Row title="컴퓨터 켤 때 같이 켜기" hint="켜져 있어야 아침 브리핑과 알림이 떠요">
            <input type="checkbox" role="switch" className="switch" aria-label="컴퓨터 켤 때 같이 켜기" checked={!!st.autostart} disabled={st.autostart == null} onChange={(e) => set('autostart', e.target.checked)} />
          </Row>
          <Choice {...p} k="look" title="캐릭터" hint={s.look === 'crow' ? '까마귀는 슬픔·얀데레 표정과 대사가 없어요' : undefined} options={Object.entries(LOOKS).map(([k, l]) => [k, l.name])} />
          <Toggle {...p} k="onTop" title="항상 다른 창 위에" hint="끄면 다른 창이 Dati를 가릴 수 있어요" />
          <Choice {...p} k="size" title="Dati 크기" options={[[0.8, '작게'], [1, '보통'], [1.25, '크게']]} />
          <Danger title="모든 설정을 처음 값으로" hint="기록, 메모, 로그인은 그대로 둬요" ask="정말 되돌릴까요?" label="되돌리기" onYes={() => act('reset')} />
        </>}

        {tab === '소리와 말투' && <>
          <Toggle {...p} k="muted" title="음소거" hint="말풍선은 그대로 떠요" />
          <Volume s={s} />
          <Row title="목소리 테스트" hint="아무 대사나 하나 들려줘요"><button disabled={s.muted} onClick={() => act('voice_test')}>들어 보기</button></Row>
          <Toggle {...p} k="voice" title="답을 목소리로 읽기" disabled={!st.voiceAvail} hint={st.voiceAvail ? '채팅 답의 앞부분을 읽어 줘요' : '지금은 목소리 서버가 꺼져 있거나 이 계정에서 쓸 수 없어요'} />
          <Toggle {...p} k="yandere" title="얀데레 대사" disabled={!LOOKS[s.look].moods} hint={LOOKS[s.look].moods ? '끄면 무서운 대사를 하지 않아요' : '까마귀는 원래 하지 않아요'} />
        </>}

        {tab === '알림' && <>
          <p className="lead">Dati가 먼저 말을 거는 때를 골라요.</p>
          <Toggle {...p} k="sayBriefing" title="아침 브리핑" hint="하루에 처음 앉았을 때 한 번" />
          <Toggle {...p} k="sayMemo" title="할 일 메모" hint="메모를 남긴 창을 다시 열었을 때" />
          <Toggle {...p} k="sayWeekly" title="주간 회고" hint="금요일 저녁 6시 이후 한 번" />
          <Toggle {...p} k="saySlack" title="영상·게임 잔소리" hint="10분 넘게 보고 있을 때. 집중 타이머와는 따로예요" />
          <Toggle {...p} k="sayRest" title="쉬자고 하기" hint="90분 넘게 쉬지 않고 일했을 때 가끔" />
          <Toggle {...p} k="sayPc" title="PC 경고" hint="CPU나 메모리가 1분 넘게 꽉 찼을 때" />
          <Toggle {...p} k="quiet" title="조용한 시간" hint="이 시간에는 위의 말을 하지 않아요. 직접 부탁한 시간 알림과 집중 타이머는 울려요" />
          <Row title="조용한 시간대"><Hour s={s} k="quietFrom" label="시작" /> 부터 <Hour s={s} k="quietTo" label="끝" /> 까지</Row>
        </>}

        {tab === '집중과 조사' && <>
          <Choice {...p} k="focusMin" title="집중 시간" hint={'시간을 말하지 않고 "집중"이라고만 했을 때'} options={[[25, '25분'], [50, '50분'], [90, '90분']]} />
          <Choice {...p} k="breakMin" title="쉬는 시간" options={[[5, '5분'], [10, '10분'], [15, '15분']]} />
          <Choice {...p} k="sites" title="자료 조사할 때 여는 사이트" hint="많을수록 오래 걸려요" options={[[3, '3곳'], [4, '4곳'], [5, '5곳']]} />
          <Choice {...p} k="keepSites" title="조사가 끝나고 남길 창" hint="주제와 잘 맞는 것만 두고 나머지 작은 창은 닫아요" options={[[1, '1곳'], [2, '2곳'], [3, '3곳']]} />
        </>}

        {tab === '기억과 개인정보' && <>
          <Toggle {...p} k="record" title="본 창과 탭 기억하기" hint="끄면 이어하기, 브리핑, 주간 회고, 지난 글 찾기에 새 기록이 안 쌓여요" />
          <Toggle {...p} k="send" title="활동을 내 Dativus 서버로 보내기" disabled={!s.record} hint="앱, 제목, 사이트 이름, 시간만 보내요. 끄면 작업 대시보드에 새 기록이 안 쌓여요" />
          <Toggle {...p} k="localOnly" title="글 정리는 이 PC의 모델만 쓰기" hint="요약과 오류 설명을 서버로 보내지 않아요. 자료 조사도 마찬가지예요. 할 일도 웹과 맞추지 않아요" />
          <h3>이 PC에서 지우기</h3>
          <Danger title={`본 창과 탭 기록 ${st.counts.timeline}개`} hint="7일이 지나면 저절로 지워져요" ask="정말 지울까요? 되돌릴 수 없어요. 서버에 이미 보낸 것은 남아요" label="지우기" disabled={!st.counts.timeline} onYes={() => act('clear_timeline')} />
          <Danger title={`할 일과 알림 ${st.counts.memos}개`} ask="정말 지울까요? 되돌릴 수 없어요" label="지우기" disabled={!st.counts.memos} onYes={() => act('clear_memos')} />
          <Danger title={`조사한 것 ${st.counts.research}개`} ask="정말 지울까요? 되돌릴 수 없어요" label="지우기" disabled={!st.counts.research} onYes={() => act('clear_research')} />
        </>}

        {tab === '연결과 업데이트' && <>
          <Row title="Dativus 서버" hint={st.server?.host}>{{ online: '연결됨', offline: '끊김', logged_out: '로그인 안 됨' }[st.server?.state] ?? '확인 중'}</Row>
          <Row title="로그인" hint={st.login?.loggedIn ? st.login.username : '웹에서 "Dati 켜기"를 누르면 로그인돼요'}>
            {st.login?.loggedIn ? <button onClick={() => act('logout')}>로그아웃</button> : '안 됨'}
          </Row>
          <Row title="브라우저 확장 (Dati 탭 도우미)" hint="탭을 찾고, 닫은 탭을 쓰던 브라우저에 다시 열 때 써요">{info ? (info.browsers ? `${info.browsers}개 연결됨` : '연결 안 됨') : '확인 중'}</Row>
          <Row title="이 PC의 모델 (Ollama)" hint="요약, 오류 설명, 자료 조사에 써요">{info ? info.model || '없음' : '확인 중'}</Row>
          <Row title="Dati 버전" hint={st.updateError ? `업데이트 확인 실패: ${st.updateError}` : st.update ? `새 버전 ${st.update.version}이 있어요` : undefined}>
            <span>{info?.version ?? ''}</span>
            {st.update ? <button className="main" disabled={st.updating} onClick={() => act('install_update')}>{st.updating ? '받는 중...' : '업데이트'}</button>
              : <button onClick={() => act('check_update')}>업데이트 확인</button>}
          </Row>
        </>}
      </main>
      <div className={`toast ${note ? 'show' : ''}`} role="status">{note}</div>
    </div>
  )
}
