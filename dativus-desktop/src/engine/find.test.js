import { test } from 'node:test'
import assert from 'node:assert/strict'
import { extractTarget, FIND_RE } from './find.js'

test('찾을 대상만 남긴다', () => {
  assert.equal(extractTarget('저장 버튼 찾아줘'), '저장')
  assert.equal(extractTarget('플러그인 버튼을 찾아줘'), '플러그인')
  assert.equal(extractTarget('버튼 찾아줘'), '버튼')
  assert.equal(extractTarget('설정 메뉴 어디야'), '설정')
  assert.equal(extractTarget('설정 어디 있어?'), '설정')
  assert.equal(extractTarget('로그인 버튼을 좀 찾아줄래'), '로그인')
  assert.equal(extractTarget('Pull requests 어딨어'), 'Pull requests')
  assert.equal(extractTarget('다운로드 위치 알려줘'), '다운로드')
})

test('찾기 요청인지 구분', () => {
  assert.ok(FIND_RE.test('저장 버튼 찾아줘'))
  assert.ok(!FIND_RE.test('오늘 뭐 먹지'))
})
