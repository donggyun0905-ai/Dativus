# Dativus 전용 샌드박스

Dativus가 스스로 쓴 파이썬 코드를 돌려 보는 곳. 사람이 쓰는 입구는 없다. 설계: [`docs/sandbox-lora-plan-2026-12.md`](../docs/sandbox-lora-plan-2026-12.md)

- 네트워크가 없다. AI 서버와는 볼륨 `sandbox_sock`의 유닉스 소켓으로만 말한다.
- 꺼져 있으면 코딩 답의 실행 확인만 건너뛰고 답은 그대로 나간다. 끄려면 `CODE_CHECK=off`.
- 격리 확인 (빠져나가 보는 코드 묶음): `docker exec dativus-fastapi-1 python -m evalset.sandbox_check`
- **하지 말 것:** 이 컨테이너에 네트워크·볼륨·환경 변수를 더하기, AI 서버에 도커 소켓 주기.
