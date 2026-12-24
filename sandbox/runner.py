"""Dativus 전용 샌드박스 — 받은 파이썬 코드를 돌려 출력만 돌려준다. 표준 라이브러리만 쓴다.

지키는 것은 이 코드가 아니라 컨테이너다 (docker-compose.yml의 sandbox):
네트워크 없음 · 읽기 전용 · 쓸 수 있는 곳 없음 · 비밀값 없음 · 메모리/프로세스 상한. 코드가 파이썬을 어떻게 빠져나가도 닿을 것이 없다.
여기서 하는 일은 한 번의 실행이 다음 실행을 망치지 못하게 하는 것뿐이다:
권한 없는 사용자(61234)로 돌리고, 시간·출력 상한을 두고, 끝나면 그 사용자의 프로세스를 모두 끝낸다.

말하는 법: 유닉스 소켓에 JSON 한 줄 {"code": "..."} → JSON 한 줄 {"prints": [[줄, 글]], "error": "", "stopped": ""}
"""
from __future__ import annotations

import json
import os
import signal
import socket
import subprocess
import sys
import threading

SOCK = os.getenv("SANDBOX_SOCKET", "/run/sandbox/s.sock")
UID = 61234                        # 호스트의 다른 것과 겹치지 않는 번호
TIMEOUT = 3.0
CPU_SEC, MEM_BYTES, NPROC, NOFILE = 2, 192 * 1024 * 1024, 24, 32
MAX_CODE, MAX_OUT = 32_000, 200_000

# print가 어느 줄에서 무엇을 냈는지 적는다. 받은 코드의 줄 번호는 그대로다
HARNESS = r'''
import builtins, io, json, sys, traceback
_rec = []
_orig = builtins.print
def _p(*a, sep=" ", end="\n", file=None, flush=False):
    buf = io.StringIO(); _orig(*a, sep=sep, end=end, file=buf)
    f = sys._getframe(1)
    _rec.append([f.f_lineno if f.f_code.co_filename == "<answer>" else 0, buf.getvalue()])
builtins.print = _p
src = sys.stdin.read()
err = ""
try:
    exec(compile(src, "<answer>", "exec"), {"__name__": "__main__"})
except BaseException as e:
    tb = [t for t in traceback.extract_tb(e.__traceback__) if t.filename == "<answer>"]
    err = f"{type(e).__name__}: {e}" + (f" (줄 {tb[-1].lineno})" if tb else "")
sys.stdout.write(json.dumps({"prints": _rec, "error": err[:500]}, ensure_ascii=False))
'''


def _child_setup() -> None:
    import resource
    os.setsid()
    try:                            # 메모리가 모자라면 받는 쪽이 아니라 이 코드가 죽는다
        with open("/proc/self/oom_score_adj", "w") as f:
            f.write("1000")
    except OSError:
        pass
    for what, n in ((resource.RLIMIT_CPU, CPU_SEC), (resource.RLIMIT_AS, MEM_BYTES), (resource.RLIMIT_FSIZE, 0),
                    (resource.RLIMIT_NOFILE, NOFILE), (resource.RLIMIT_CORE, 0),
                    (getattr(resource, "RLIMIT_MSGQUEUE", resource.RLIMIT_CORE), 0)):
        resource.setrlimit(what, (n, n))
    if os.getuid() == 0:
        resource.setrlimit(resource.RLIMIT_NPROC, (NPROC, NPROC))
        os.setgroups([])
        os.setgid(UID)
        os.setuid(UID)


def _kill_all(pid: int) -> None:
    """돌린 코드와 그것이 몰래 남긴 프로세스까지. 그 사용자가 되어 '내 것 모두'에 신호를 보낸다 (KILL 권한이 필요 없다)."""
    if os.getuid() != 0:            # 시험 환경: 묶음만
        try:
            os.killpg(pid, signal.SIGKILL)
        except (ProcessLookupError, PermissionError):
            pass
        return
    kid = os.fork()
    if kid == 0:
        try:
            os.setgroups([])
            os.setgid(UID)
            os.setuid(UID)
            os.kill(-1, signal.SIGKILL)
        finally:
            os._exit(0)
    os.waitpid(kid, 0)


def run_code(code: str) -> dict:
    p = subprocess.Popen([sys.executable, "-I", "-S", "-c", HARNESS], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                         stderr=subprocess.DEVNULL, cwd="/", env={}, preexec_fn=_child_setup)
    late = threading.Event()

    def stop() -> None:
        late.set()
        _kill_all(p.pid)
    timer = threading.Timer(TIMEOUT, stop)
    timer.start()
    try:
        try:
            p.stdin.write(code.encode("utf-8", "replace"))
            p.stdin.close()
        except BrokenPipeError:
            pass
        raw = p.stdout.read(MAX_OUT + 1)      # 끝없이 찍어도 여기까지만 받는다
    finally:
        timer.cancel()
        _kill_all(p.pid)
        p.wait()
        p.stdout.close()
    if late.is_set():
        return {"prints": [], "error": "", "stopped": "시간 초과"}
    if len(raw) > MAX_OUT:
        return {"prints": [], "error": "", "stopped": "출력이 너무 김"}
    try:
        data = json.loads(raw)
        return {"prints": [[int(n), str(t)] for n, t in data["prints"]], "error": str(data["error"]), "stopped": ""}
    except (ValueError, KeyError, TypeError):
        return {"prints": [], "error": "", "stopped": "자원 제한"}


def _handle(conn: socket.socket) -> None:
    conn.settimeout(3)
    buf = b""
    while b"\n" not in buf and len(buf) <= MAX_CODE * 6:     # 한글은 JSON에서 \uXXXX 여섯 글자
        part = conn.recv(65536)
        if not part:
            break
        buf += part
    code = json.loads(buf)["code"]
    if not isinstance(code, str) or len(code.encode("utf-8", "replace")) > MAX_CODE:
        out = {"prints": [], "error": "", "stopped": "코드가 너무 김"}
    else:
        out = run_code(code)
    conn.sendall(json.dumps(out, ensure_ascii=False).encode("utf-8", "replace") + b"\n")


def serve() -> None:
    try:
        os.unlink(SOCK)
    except FileNotFoundError:
        pass
    srv = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    srv.bind(SOCK)
    os.chmod(SOCK, 0o600)
    srv.listen(8)
    print("sandbox ready", flush=True)
    while True:                     # 한 번에 하나씩: 앞 코드가 다음 코드를 엿보지 못하게
        conn, _ = srv.accept()
        with conn:
            try:
                _handle(conn)
            except Exception as e:  # noqa: BLE001 - 잘못된 요청 하나로 멈추지 않는다
                print(f"요청 실패: {type(e).__name__}", flush=True)


if __name__ == "__main__":
    serve()
