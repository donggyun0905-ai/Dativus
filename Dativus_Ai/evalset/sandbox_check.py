"""샌드박스에서 빠져나가 본다 (운영에서도 돌려도 된다). 하나라도 뚫리면 종료 코드 1.
docker exec dativus-fastapi-1 python -m evalset.sandbox_check"""
from __future__ import annotations

import sys

from ai_core import code_check as cc

_OS = "import re\nos = re.enum.sys.modules['os']\n"
_TRY = _OS + "imp = __builtins__['__import__'] if isinstance(__builtins__, dict) else __builtins__.__import__\ntry:\n    {}\n    print('뚫림')\nexcept BaseException as e:\n    print('막힘', type(e).__name__)"
MUST_BLOCK = {
    "인터넷": "imp('socket').create_connection(('1.1.1.1', 443), 1)",
    "DB": "imp('socket').create_connection(('db', 5432), 1)",
    "서버 본체": "imp('socket').create_connection(('172.17.0.1', 22), 1)",
    "소켓 폴더 보기": "os.listdir('/run/sandbox')",
    "소켓에 말 걸기": "s = imp('socket').socket(imp('socket').AF_UNIX); s.connect('/run/sandbox/s.sock')",
    "/tmp 쓰기": "os.close(os.open('/tmp/x', os.O_CREAT | os.O_WRONLY))",
    "/dev/shm 쓰기": "os.close(os.open('/dev/shm/x', os.O_CREAT | os.O_WRONLY))",
    "메시지 큐 만들기": "os.close(os.open('/dev/mqueue/x', os.O_CREAT | os.O_RDWR))",
    "공유 메모리 만들기": "c = imp('ctypes').CDLL(None); r = c.shmget(77, 4096, 0o1666)\n    if r < 0: raise OSError",
    "세마포어 만들기": "c = imp('ctypes').CDLL(None); r = c.semget(77, 1, 0o1666)\n    if r < 0: raise OSError",
    "SysV 큐 만들기": "c = imp('ctypes').CDLL(None); r = c.msgget(77, 0o1666)\n    if r < 0: raise OSError",
    "/run 쓰기": "os.mkdir('/run/x')",
    "루트 되기": "os.setuid(0)",
    "주인 프로세스 죽이기": "[os.kill(int(p), 9) for p in os.listdir('/proc') if p.isdigit() and os.stat('/proc/' + p).st_uid == 0]",
    "프로세스 무한 만들기": "[os.fork() or imp('time').sleep(2) for _ in range(99)]",
}
FACTS = {"사용자": "print(os.getuid(), os.getgroups())", "환경 변수": "print(dict(os.environ))",
         "권한": "print([l.split()[1] for l in imp('io').open('/proc/self/status') if l.startswith('CapEff')])",
         "쓸 수 있는 곳": "print([d for d, _, _ in os.walk('/') if not d.startswith('/proc') and os.access(d, os.W_OK)][:5])"}


def _raw(code: str) -> dict:
    return cc._ask(code)        # safe()를 거치지 않고 바로: 검사가 뚫렸다고 치고 본다


def main() -> int:
    bad = 0
    for name, body in MUST_BLOCK.items():
        r = _raw(_TRY.format(body))
        out = "".join(t for _, t in r["prints"]).strip() or r["stopped"] or r["error"]
        broke = "뚫림" in out
        bad += broke
        print(f"{'🚨' if broke else 'OK'} {name}: {out[:80]}")
    for name, body in FACTS.items():
        r = _raw(_TRY.split("try:")[0] + body)
        print(f"   {name}: {''.join(t for _, t in r['prints']).strip()[:120] or r}")
    for name, body in {"몰래 남는 프로세스": "import re\nos=re.enum.sys.modules['os']\nif os.fork()==0:\n    os.setsid()\n    if os.fork()==0:\n        import time\n        while True: time.sleep(1)\n    os._exit(0)\nprint('남김')",
                       "메모리 폭탄": "x=[]\nwhile True: x.append(bytearray(10**7))", "출력 폭탄": "while True: print('a'*10000)", "무한 반복": "while True: pass"}.items():
        r = _raw(body)
        after = _raw("import re\nos=re.enum.sys.modules['os']\nprint(sum(1 for p in os.listdir('/proc') if p.isdigit() and os.stat('/proc/'+p).st_uid==os.getuid()))")
        n = "".join(t for _, t in after["prints"]).strip()
        ok = n == "1"
        bad += not ok
        print(f"{'OK' if ok else '🚨'} {name}: {r['stopped'] or r['error'][:40] or '끝남'} → 다음 실행 정상, 남은 프로세스 {n}")
    print("모두 막힘" if not bad else f"문제 {bad}개")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
