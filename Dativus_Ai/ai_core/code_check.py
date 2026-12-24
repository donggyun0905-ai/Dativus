"""코딩 답 속 파이썬 코드를 실제로 돌려 확인한다 (계획서 1번).

12/19 "파이썬 리스트 뒤집는 법"에 3b가 틀린 출력을 주석으로 달았다. 모델이 말한 출력 대신 실제 출력을 보인다.
- 돌리는 곳: 네트워크·비밀·쓸 곳이 없는 별도 컨테이너 (sandbox/). 여기서는 절대 돌리지 않는다.
  12/20에는 이 서버의 자식 프로세스에서 돌렸는데 `re.enum.sys.modules['os']`로 빠져나갈 수 있었다. 지키는 것은 아래 검사가 아니라 그 컨테이너다.
- 아래 safe()는 보안이 아니라 '돌려 볼 뜻이 있는 코드인가'만 본다: 파일·입력·외부 패키지를 쓰는 코드는 거기서 돌려도 결과가 다르다.
- 주석에 적은 출력(`# 출력: [3, 2, 1]`, `# → 6`)이 실제와 다르면 실제 출력으로 고친다.
- 코드 블록 아래에 실제 출력을 붙인다(짧을 때). 오류가 나면 그 오류를 돌려준다(고쳐 쓰기·알림은 부르는 쪽).
"""
from __future__ import annotations

import ast
import json
import os
import re
import socket

ALLOWED_MODULES = frozenset({
    "math", "cmath", "random", "statistics", "itertools", "functools", "collections", "heapq", "bisect", "re", "json",
    "datetime", "time", "decimal", "fractions", "copy", "textwrap", "array", "operator", "string", "typing", "dataclasses",
    "enum", "abc", "contextlib", "base64", "hashlib", "calendar", "pprint", "uuid", "numbers", "types",
})
BANNED_NAMES = frozenset({"open", "exec", "eval", "compile", "__import__", "input", "breakpoint", "help", "exit", "quit"})

SOCK = os.getenv("SANDBOX_SOCKET", "/run/sandbox/s.sock")
WAIT_SEC = 8.0           # 샌드박스는 한 번에 하나씩, 최대 3초씩 돌린다
MAX_CODE = 30_000        # 바이트
MAX_OUT = 2000
SHOW_LINES = 8           # 실행 결과를 답에 붙일 때 최대 줄 수


def enabled() -> bool:
    """CODE_CHECK=on이고 샌드박스가 떠 있을 때만."""
    return os.getenv("CODE_CHECK", "off").strip().lower() in ("on", "1", "true", "yes") and os.path.exists(SOCK)


_BLOCK = re.compile(r"```(?:python|py|python3)[ \t]*\n(.*?)```", re.S | re.I)
# 줄 끝 주석에 적힌 기대 출력: "# 출력: x", "# 결과: x", "# Output: x", "# → x", "# -> x", "# x" (print 줄만)
_EXPECT = re.compile(r"#\s*(?:출력|결과|실행|output|result|out)(?:\s*(?:결과|값))?\s*[:：]\s*(.+?)\s*$"
                     r"|#\s*(?:→|->|=>)\s*(.+?)\s*$", re.I)


def blocks(answer: str) -> list[tuple[int, int, str]]:
    """[(시작, 끝, 코드)] — 답 속 파이썬 블록."""
    return [(m.start(1), m.end(1), m.group(1)) for m in _BLOCK.finditer(answer or "")]


def safe(code: str) -> tuple[bool, str]:
    """(돌려 볼 만한가, 이유). 보안 검사가 아니다 (맨 위 설명)."""
    try:
        tree = ast.parse(code)
    except SyntaxError as e:
        return False, f"문법 오류: {e.msg} (줄 {e.lineno})"
    except (ValueError, RecursionError, MemoryError):
        return False, "읽을 수 없는 코드"
    if len(code.encode("utf-8", "replace")) > MAX_CODE:
        return False, "코드가 너무 김"
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            bad = [a.name for a in node.names if a.name.split(".")[0] not in ALLOWED_MODULES]
            if bad:
                return False, f"여기 없는 모듈 {bad[0]}"
        elif isinstance(node, ast.ImportFrom):
            if (node.module or "").split(".")[0] not in ALLOWED_MODULES or node.level:
                return False, f"여기 없는 모듈 {node.module}"
        elif isinstance(node, ast.Name) and node.id in BANNED_NAMES:
            return False, f"여기서 뜻이 없는 {node.id}"
    return True, ""


def _show_last(code: str) -> str:
    """마지막 줄이 값만 있는 식(`sum_of_primes(100)`)이면 파이썬 대화창처럼 그 값을 찍는다. 줄 번호는 그대로."""
    tree = ast.parse(code)
    last = tree.body[-1] if tree.body else None
    if not isinstance(last, ast.Expr) or (isinstance(last.value, ast.Call) and getattr(last.value.func, "id", "") == "print"):
        return code
    lines = code.split("\n")
    seg = "\n".join(lines[last.lineno - 1:last.end_lineno])
    lines[last.lineno - 1:last.end_lineno] = [f"__v = ({seg.strip()})", "if __v is not None: print(__v)"]
    return "\n".join(lines)


def _ask(code: str) -> dict:
    """샌드박스에 보내고 답을 받는다: {"prints": [[줄, 글]], "error", "stopped"}. 못 닿으면 OSError."""
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as s:
        s.settimeout(WAIT_SEC)
        s.connect(SOCK)
        s.sendall(json.dumps({"code": code}).encode() + b"\n")
        buf = b""
        while not buf.endswith(b"\n") and len(buf) < 2_000_000:
            part = s.recv(65536)
            if not part:
                break
            buf += part
    return json.loads(buf)


def run(code: str) -> dict:
    """{"ok", "prints": [(줄, 글)], "output", "error", "skipped"}. 돌려 볼 수 없으면 skipped에 이유."""
    none = {"ok": False, "prints": [], "output": "", "error": "", "skipped": ""}
    ok, why = safe(code)
    if not ok:
        return {**none, "error": why if why.startswith("문법") else "", "skipped": why}
    try:
        data = _ask(_show_last(code))
        prints = [(int(n), str(t)) for n, t in data["prints"]]
        err, stopped = str(data["error"]), str(data["stopped"])
    except (OSError, ValueError, KeyError, TypeError) as e:
        return {**none, "skipped": f"샌드박스에 못 닿음 ({type(e).__name__})"}
    if stopped or "MemoryError" in err:
        return {**none, "skipped": stopped or "자원 제한"}
    output = "".join(t for _, t in prints)[:MAX_OUT]
    # 정의 안 한 이름(my_object 등)을 쓰는 예시 조각: 판단하지 않는다
    if err.startswith(("NameError", "UnboundLocalError", "ModuleNotFoundError", "ImportError")):
        return {**none, "prints": prints, "skipped": "예시 조각"}
    return {"ok": not err, "prints": prints, "output": output, "error": err, "skipped": ""}


def _norm(s: str) -> str:
    s = s.strip().strip("`").replace('"', "'")
    return re.sub(r"\s+", "", s)


def expected(code: str) -> dict[int, str]:
    """{줄 번호: 주석에 적은 기대 출력} — print가 있는 줄만."""
    out = {}
    for i, line in enumerate(code.split("\n"), 1):
        if "print(" not in line:
            continue
        m = _EXPECT.search(line)
        if m:
            out[i] = (m.group(1) or m.group(2)).strip()
    return out


def fix_comments(code: str, result: dict) -> tuple[str, int]:
    """기대 출력 주석이 실제와 다르면 실제로 고친다. (고친 코드, 고친 수). 한 줄에서 여러 번 찍힌 건 건드리지 않는다."""
    exp = expected(code)
    if not exp or not result.get("ok"):
        return code, 0
    by_line: dict[int, list[str]] = {}
    for ln, text in result["prints"]:
        by_line.setdefault(ln, []).append(text.rstrip("\n"))
    lines = code.split("\n")
    fixed = 0
    for ln, want in exp.items():
        got = by_line.get(ln)
        if not got or len(got) != 1 or "\n" in got[0]:
            continue
        if _norm(got[0]) != _norm(want):
            m = _EXPECT.search(lines[ln - 1])
            head = lines[ln - 1][:m.start()]
            label = re.match(r"#\s*([^:：]+[:：]|→|->|=>)", m.group(0))
            lines[ln - 1] = f"{head}# {label.group(1).strip() if label else '출력:'} {got[0]}"
            fixed += 1
    return "\n".join(lines), fixed


def output_note(result: dict) -> str:
    """코드 블록 아래에 붙일 실제 출력 (짧을 때만)."""
    out = result.get("output", "").rstrip("\n")
    if not result.get("ok") or not out:
        return ""
    lines = out.split("\n")
    if len(lines) > SHOW_LINES or len(out) > 400:
        return ""
    return "실행해 본 출력:\n```\n" + out + "\n```"


def check(answer: str) -> dict:
    """답 속 파이썬 블록을 모두 돌려 본다.
    {"answer": 고친 답, "fixed": 고친 주석 수, "ran": 돌린 블록 수, "errors": [(블록 번호, 오류)]}"""
    out, pos, fixed, ran, errors = [], 0, 0, 0, []
    for i, (start, end, code) in enumerate(blocks(answer)):
        res = run(code)
        if res["skipped"] and not res["error"]:
            continue
        ran += 1
        new_code, n = fix_comments(code, res)
        fixed += n
        close = answer.find("```", end) + 3
        out.append(answer[pos:start] + new_code + answer[end:close])
        note = output_note(res)
        if note and "실행해 본 출력" not in answer[close:close + 40]:
            out.append("\n" + note)
        pos = close
        if res["error"]:
            errors.append((i, res["error"]))
    out.append(answer[pos:])
    return {"answer": "".join(out), "fixed": fixed, "ran": ran, "errors": errors}


def error_note(errors: list[tuple[int, str]]) -> str:
    return "⚠️ 위 코드를 실제로 돌려 보니 오류가 나요: " + "; ".join(e for _, e in errors) + ". 고쳐서 쓰셔야 해요."
