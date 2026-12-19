"""답을 다 쓴 뒤에 돌릴 일 (개인 모드 속도).

개인 모드의 로컬 모델은 한 번에 한 요청만 처리한다(Ollama NUM_PARALLEL=1).
대화 기록에서 관계를 뽑는 일 같은 뒷일이 답보다 먼저 모델을 잡으면, 답의 첫 글자가 그만큼(약 5초) 늦어진다.
그래서 뒷일은 여기 모아 두었다가 답이 끝나면(critic 노드) 시작한다.
critic까지 가지 않는 길이 있어도 일이 영영 묻히지 않게, 일정 시간이 지나면 저절로 시작한다.
"""
import threading
import time

WAIT_SEC = 90          # 답이 끝났다는 신호가 없어도 이만큼 지나면 시작한다

_lock = threading.Lock()
_jobs: list = []       # (넣은 시각, 함수, 인자)


def _start(fn, args) -> None:
    threading.Thread(target=fn, args=args, daemon=True).start()


def defer(fn, *args) -> None:
    """fn(*args)를 답이 끝난 뒤에 돌린다."""
    item = (time.monotonic(), fn, args)
    with _lock:
        _jobs.append(item)
    timer = threading.Timer(WAIT_SEC, _late, args=(item,))
    timer.daemon = True
    timer.start()


def _late(item) -> None:
    with _lock:
        if item not in _jobs:
            return
        _jobs.remove(item)
    _start(item[1], item[2])


def flush() -> int:
    """모아 둔 일을 모두 시작한다. 시작한 개수를 돌려준다."""
    with _lock:
        jobs, _jobs[:] = list(_jobs), []
    for _, fn, args in jobs:
        _start(fn, args)
    return len(jobs)


def pending() -> int:
    with _lock:
        return len(_jobs)
