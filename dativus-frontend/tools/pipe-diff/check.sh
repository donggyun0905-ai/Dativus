#!/bin/sh
# 화면의 계산(pipeRun.js)과 나온 파이썬(pipeCode.js)의 결과가 같은지: sh check.sh [씨앗] [개수] [dbt]
# 둘 중 하나나 pipe.js를 고치면 돌린다. 도커만 있으면 되고, 시험용 DB는 끝나면 사라진다
set -e
HERE=$(cd "$(dirname "$0")" && pwd); OUT=$(mktemp -d); N=pipe-diff-$$
trap 'docker stop $N-db >/dev/null 2>&1; docker network rm $N >/dev/null 2>&1; rm -r "$OUT"' EXIT
docker run --rm -u "$(id -u):$(id -g)" -v "$HERE/../..":/app:ro -v "$OUT":/out -w /app/tools/pipe-diff node:22-alpine node make.mjs "${1:-7}" "${2:-300}" /out/cases "$3"
docker network create $N >/dev/null
docker run -d --rm --name $N-db --network $N -e POSTGRES_PASSWORD=x postgres:16-alpine >/dev/null
sleep 5
docker run --rm --network $N -v "$OUT/cases":/cases:ro -v "$HERE":/t:ro -e DATABASE_URL=postgresql+psycopg2://postgres:x@$N-db/postgres -e DB_HOST=$N-db -e DB_PASSWORD=x -e DO_NOT_TRACK=1 python:3.12-slim sh -c "pip install -q pandas sqlalchemy psycopg2-binary ${3:+dbt-postgres} 2>/dev/null; python -W ignore /t/run.py /cases"
