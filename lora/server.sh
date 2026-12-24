#!/usr/bin/env bash
# 학습한 LoRA를 서버에서 합치고, 시험하고, 켜고 끈다. 원래 모델은 바꾸지 않는다. 설명은 README.md
#   ./server.sh add dati-v1.zip    합쳐서 새 모델 dati-v1을 만든다 (1분쯤). 아직 쓰이지 않는다
#   ./server.sh test v1            원래 모델과 평가 문항을 견준다 (40분쯤, 그동안 답이 느려진다)
#   ./server.sh on v1 | off        켜기 | 원래 모델로 되돌리기 (AI 서버가 1분쯤 다시 켜진다)
#   ./server.sh status | remove v1
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
APP="${DATIVUS_AI:-dativus-fastapi-1}"; OLLAMA="${DATIVUS_OLLAMA:-dativus-ollama-1}"
BASE="${LORA_BASE_MODEL:-qwen2.5:3b}"; WORK="${LORA_WORK:-$HOME/.dati-lora}"
SWITCH=/app/data/active_model
mkdir -p "$WORK"; chmod 700 "$WORK"
die() { echo "$*" >&2; exit 1; }
name_ok() { [[ "${1:-}" =~ ^[a-z0-9][a-z0-9-]{0,24}$ ]] || die "이름은 영어 소문자·숫자·-만 돼요 (예: v1)"; }
has() { docker exec "$OLLAMA" ollama show "$1" >/dev/null 2>&1; }
current() { docker exec "$APP" cat "$SWITCH" 2>/dev/null || true; }

restart_ai() {      # 다시 켜고, 바라던 모델로 떴는지 본다
  local since; since="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  docker restart "$APP" >/dev/null
  for _ in $(seq 1 60); do
    if docker logs --since "$since" "$APP" 2>&1 | grep -q "startup complete"; then
      docker logs --since "$since" "$APP" 2>&1 | grep "학습 모델" | head -1 || true
      return 0
    fi
    sleep 3
  done
  return 1
}

cmd_add() {
  local zip="${1:-}" name blob
  [ -f "$zip" ] || die "파일이 없어요: $zip"
  name="$(basename "$zip" .zip)"; name="${name#dati-}"; name_ok "$name"
  has "dati-$name" && die "dati-$name이 이미 있어요. 먼저 remove 하거나 다른 이름으로 학습해 주세요."
  has "$BASE" || die "원래 모델 $BASE이 Ollama에 없어요"
  tmp="$(mktemp -d "$WORK/build.XXXXXX")"; trap 'rm -rf "$tmp"' EXIT     # 중간에 멈춰도 2GB짜리가 남지 않게
  # 압축에서 정해 둔 파일 셋만 꺼낸다
  python3 - "$zip" "$tmp" <<'PY' || die "PC에서 만든 dati-….zip이 맞는지 확인해 주세요"
import sys, zipfile, pathlib
z, out = zipfile.ZipFile(sys.argv[1]), pathlib.Path(sys.argv[2])
for n in ("adapter_config.json", "adapter_model.safetensors", "info.json"):
    if z.getinfo(n).file_size > 1_500_000_000: raise SystemExit("너무 커요")
    (out / n).write_bytes(z.read(n))
PY
  docker build -q -t dati-lora-merge "$HERE" >/dev/null
  blob="$(docker exec "$OLLAMA" ollama show "$BASE" --modelfile | sed -n 's/^FROM \(\/.*\)$/\1/p' | head -1)"
  [ -n "$blob" ] || die "원래 모델 파일을 찾지 못했어요"
  # Ollama의 모델 파일은 root만 읽는다. 컨테이너 안에서만 root로, 네트워크 없이, 원본은 읽기 전용으로
  docker run --rm --network none --memory 2g --volumes-from "$OLLAMA:ro" -v "$tmp:/w" dati-lora-merge \
    python /opt/merge.py "$blob" /w /w/model.gguf || die "합치지 못했어요 (위의 까닭을 봐 주세요)"
  # 대화 틀·끝 표시는 원래 모델 것을 그대로 쓴다
  docker exec "$OLLAMA" ollama show "$BASE" --modelfile | sed '/^LICENSE/,$d' | grep -v '^#' | sed 's#^FROM .*#FROM /tmp/dati-lora.gguf#' > "$tmp/Modelfile"
  docker cp -q "$tmp/model.gguf" "$OLLAMA:/tmp/dati-lora.gguf"; docker cp -q "$tmp/Modelfile" "$OLLAMA:/tmp/dati-lora.mf"
  docker exec "$OLLAMA" ollama create "dati-$name" -f /tmp/dati-lora.mf >/dev/null 2>&1 || { docker exec "$OLLAMA" rm -f /tmp/dati-lora.gguf /tmp/dati-lora.mf; die "Ollama에 넣지 못했어요"; }
  docker exec "$OLLAMA" rm -f /tmp/dati-lora.gguf /tmp/dati-lora.mf
  cp "$tmp/info.json" "$WORK/$name.json"
  echo "dati-$name을 만들었어요. 아직 쓰이지 않아요. 다음: $0 test $name"
}

evaluate() {        # $1 모델 → 결과 파일을 $2로
  echo "평가 중: $1"
  docker exec -e LOCAL_LLM_MODEL="$1" -e ACTIVE_MODEL_FILE=/nonexistent -e ARGS="${LORA_EVAL_ARGS:---repeats 2}" "$APP" sh -c \
    'cd /app && rm -rf /tmp/lora-eval && mkdir /tmp/lora-eval && python -m evalset.run full $ARGS --stream > /tmp/lora-eval/log 2>&1; f=$(ls -t evalset/results/*-full.json 2>/dev/null | head -1); [ -n "$f" ] && mv "$f" /tmp/lora-eval/r.json' \
    || die "평가를 끝내지 못했어요: docker exec $APP tail /tmp/lora-eval/log"
  docker cp -q "$APP:/tmp/lora-eval/r.json" "$2"
}
cmd_test() {
  name_ok "${1:-}"; has "dati-$1" || die "dati-$1이 없어요. 먼저 add 해 주세요."
  rm -f "$WORK/$1.ok"
  evaluate "$BASE" "$WORK/$1.base.json"; evaluate "dati-$1" "$WORK/$1.new.json"
  docker cp -q "$WORK/$1.base.json" "$APP:/tmp/lora-eval/a.json"; docker cp -q "$WORK/$1.new.json" "$APP:/tmp/lora-eval/b.json"
  if docker exec "$APP" python -m evalset.run model /tmp/lora-eval/a.json /tmp/lora-eval/b.json; then touch "$WORK/$1.ok"; echo "다음: $0 on $1"; fi
  docker exec "$APP" rm -rf /tmp/lora-eval
}

cmd_on() {
  name_ok "${1:-}"; has "dati-$1" || die "dati-$1이 없어요."
  grep -q '"practice": true' "$WORK/$1.json" 2>/dev/null && die "연습용 모델은 켜지 않아요."
  [ -f "$WORK/$1.ok" ] || die "시험을 통과한 기록이 없어요. 먼저: $0 test $1"
  docker exec "$APP" sh -c "mkdir -p /app/data && printf 'dati-$1' > $SWITCH"
  if restart_ai && docker exec "$APP" python -c "from ai_core import active_model as m; raise SystemExit(m.name() != 'dati-$1')" >/dev/null; then echo "dati-$1을 켰어요. 되돌리기: $0 off"
  else echo "제대로 켜지지 않아서 되돌려요."; cmd_off; exit 1; fi
}
cmd_off() { docker exec "$APP" rm -f "$SWITCH"; restart_ai || die "AI 서버가 늦게 켜져요. docker logs $APP 을 봐 주세요."; echo "원래 모델($BASE)을 써요."; }
cmd_status() { local c; c="$(current)"; echo "지금: ${c:-$BASE (원래 모델)}"; docker exec "$OLLAMA" ollama list | awk 'NR==1 || /^dati-/'; }
cmd_remove() {
  name_ok "${1:-}"; [ "$(current)" = "dati-$1" ] && die "지금 쓰는 모델이에요. 먼저: $0 off"
  docker exec "$OLLAMA" ollama rm "dati-$1" >/dev/null 2>&1 || die "dati-$1이 없어요."
  rm -f "$WORK/$1".*; echo "dati-$1을 지웠어요."
}
case "${1:-}" in add|test|on|off|status|remove) c="$1"; shift; "cmd_$c" "$@";; *) sed -n '2,8p' "$0"; exit 1;; esac
