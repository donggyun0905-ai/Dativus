#!/usr/bin/env bash
# 서버 자동 반영: main에 새 커밋이 있으면 받아서 다시 띄운다. systemd 타이머가 5분마다 부른다 (docs/deploy-server.md 15장)
#
# - 서버가 GitHub에서 '당겨 오는' 방식이다. 밖에서 서버로 들어오는 길(포트, 러너)이 필요 없다
# - 설정은 같은 폴더의 auto-update.env (git에 안 올림, auto-update.env.example 참고)
# - 다시 띄운 뒤 건강 확인이 실패하면 이전 커밋으로 되돌리고, 그 커밋은 bad-commits에 적어 다시 받지 않는다
# - 서버 쪽에서 고친 파일(추적 중인 파일)이 있으면 건드리지 않고 건너뛴다
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ENV_FILE="${AUTO_UPDATE_ENV:-$HERE/auto-update.env}"
[ -f "$ENV_FILE" ] || { echo "설정 파일이 없어요: $ENV_FILE"; exit 2; }
# shellcheck disable=SC1090
. "$ENV_FILE"
STATE="${STATE_DIR:-$HOME/.dati-auto-update}"
mkdir -p "$STATE"
exec 9>"$STATE/lock"
# 같은 잠금을 쓰는 다른 작업(홈랩 cron 등)과 시각이 겹치면 잠깐 기다린다 (LOCK_WAIT초, 기본 120)
flock -w "${LOCK_WAIT:-120}" 9 || { echo "이미 도는 중 (잠금을 쥔 프로세스: fuser -v $STATE/lock)"; exit 0; }

# 띄우는 명령은 잠금 파일(9번)을 닫고, 최대 UP_TIMEOUT 동안만 돌린다.
# 닫지 않으면 그 명령이 남긴 백그라운드 프로세스가 잠금을 물려받아, 스크립트가 끝나도
# 다음 실행이 계속 '이미 도는 중'으로 건너뛴다 (2026-12-17 서버에서 반영이 멈춘 원인 후보)
run_up() { timeout "${UP_TIMEOUT:-30m}" bash -c "$1" 9>&-; }

log() { echo "[auto-update] $(date '+%F %T') $*"; }

healthy() {   # $1: 확인 주소 (비우면 확인 안 함). 최대 5분 기다린다
  [ -z "$1" ] && return 0
  for _ in $(seq 1 30); do
    curl -fsS -m 5 -o /dev/null "$1" && return 0
    sleep 10
  done
  return 1
}

update_repo() {   # $1 이름  $2 폴더  $3 띄우는 명령  $4 건강 확인 주소
  local name="$1" dir="$2" up="$3" health="$4"
  [ -z "$dir" ] && return 0
  cd "$dir" || { log "$name: 폴더 없음 $dir"; return 1; }
  git fetch -q origin main || { log "$name: fetch 실패"; return 1; }
  local cur new
  cur="$(git rev-parse HEAD)"; new="$(git rev-parse origin/main)"
  [ "$cur" = "$new" ] && return 0
  if grep -qx "$new" "$STATE/bad-commits" 2>/dev/null; then return 0; fi
  if ! git diff --quiet || ! git diff --cached --quiet; then
    log "$name: 서버에서 고친 파일이 있어 건너뜀 (git status 확인)"; return 1
  fi
  if ! git merge -q --ff-only origin/main; then
    log "$name: main으로 바로 못 넘어감 (서버 쪽 커밋이 있음). 건너뜀"; return 1
  fi
  log "$name: ${cur:0:7} → ${new:0:7} 다시 띄우는 중"
  if run_up "$up" && healthy "$health"; then
    log "$name: 완료 ${new:0:7}"
    return 0
  fi
  log "$name: 실패. ${cur:0:7}로 되돌림, ${new:0:7}은 다시 받지 않음"
  echo "$new" >> "$STATE/bad-commits"
  git reset -q --hard "$cur"
  run_up "$up" && healthy "$health" && log "$name: 되돌리기 완료" || log "$name: 되돌리기도 실패. 손으로 확인 필요"
  return 1
}

rc=0
update_repo brain_data "${BRAIN_DIR:-}" "${BRAIN_UP:-}" "${BRAIN_HEALTH:-}" || rc=1
update_repo dativus "${DATIVUS_DIR:-}" "${DATIVUS_UP:-}" "${DATIVUS_HEALTH:-}" || rc=1
docker image prune -f >/dev/null 2>&1 || true   # 다시 빌드하며 생긴 이름 없는 이미지 정리
exit $rc
