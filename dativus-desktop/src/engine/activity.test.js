import { test } from 'node:test'
import assert from 'node:assert/strict'
import { classify, createActivityTracker, summarize } from './activity.js'
import { createEngine, memoryStore, dayKey } from './engine.js'

test('브라우저 탭 제목으로 분류', () => {
  assert.equal(classify({ app: 'chrome.exe', title: '고양이 모음 - YouTube - Chrome' }), 'video')
  assert.equal(classify({ app: 'msedge', title: 'ChatGPT' }), 'ai_chat')
  assert.equal(classify({ app: 'whale.exe', title: 'Gemini - 대화' }), 'ai_chat')
  assert.equal(classify({ app: 'chrome', title: 'donggyun/Dativus: Pull Request #3 · GitHub' }), 'work')
  assert.equal(classify({ app: 'chrome', title: '네이버' }), 'other')
})

test('앱 이름과 경로로 분류', () => {
  assert.equal(classify({ app: 'Code.exe', title: 'App.jsx - Dativus' }), 'work')
  assert.equal(classify({ app: 'LeagueClient.exe', title: 'League of Legends' }), 'game')
  assert.equal(classify({ app: 'Hades.exe', title: 'Hades', path: 'D:\\SteamLibrary\\steamapps\\common\\Hades\\Hades.exe' }), 'game')
  assert.equal(classify({ app: 'Claude', title: 'Claude' }), 'ai_chat')
  assert.equal(classify(null), 'other')
})

test('같은 활동이 이어지는 시간과 오늘 누적', () => {
  let t = new Date(2026, 11, 13, 10, 0).getTime()
  const store = memoryStore()
  const tr = createActivityTracker({ store, now: () => t, dayKey })
  tr.tick('work'); t += 5000
  assert.equal(tr.tick('work').streakSec, 5)
  t += 5000
  assert.equal(tr.tick('video').streakSec, 0)
  t += 120_000                                   // 60초 넘는 간격은 60초로 자른다
  tr.tick('video')
  assert.deepEqual(tr.today(), { work: 10, video: 60 })
  t += 5000
  tr.tick('video', { away: true })               // 자리 비움은 세지 않음
  assert.deepEqual(tr.today(), { work: 10, video: 60 })
})

test('요약 문장', () => {
  assert.equal(summarize({ work: 3 * 3600 + 600, video: 1200, other: 30 }), '오늘은 작업 3시간 10분, 영상 20분')
  assert.equal(summarize({}), '오늘은 아직 기록이 없어')
})

test('영상/게임 10분 넘으면 한마디 (얀데레 끄면 조용)', () => {
  const eng = createEngine({ store: memoryStore() })
  assert.equal(eng.handle({ type: 'activity', category: 'video', streakSec: 300 }), null)
  assert.equal(eng.handle({ type: 'activity', category: 'work', streakSec: 9999 }), null)
  assert.equal(eng.handle({ type: 'activity', category: 'game', streakSec: 601 }), 'slacking_on_screen')
  const off = createEngine({ store: memoryStore(), settings: { yandere: false } })
  assert.equal(off.handle({ type: 'activity', category: 'video', streakSec: 999 }), null)
})
