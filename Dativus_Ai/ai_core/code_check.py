"""코딩 답 속 파이썬 코드를 실제로 돌려 확인한다 (계획서 1번).

12/19 "파이썬 리스트 뒤집는 법"에 3b가 틀린 출력을 주석으로 달았다. 모델이 말한 출력 대신 실제 출력을 보인다.
- 돌리는 코드: ```python 블록 중 아래 '허용 목록'을 통과한 것만. 파일·네트워크·OS·eval/exec·__밑줄__ 접근은 막는다.
- 돌리는 곳: 따로 띄운 파이썬 프로세스(-I -S), 환경 변수 없음(키가 보이지 않게), 빈 임시 폴더, CPU 2초·메모리 256MB·
  파일 쓰기 0바이트 제한. 허용 목록이 1차 방어, 프로세스 제한이 2차 방어.
- 주석에 적은 출력(`# 출력: [3, 2, 1]`, `# → 6`)이 실제와 다르면 실제 출력으로 고친다.
- 코드 블록 아래에 실제 출력을 붙인다(짧을 때). 오류가 나면 그 오류를 돌려준다(고쳐 쓰기·알림은 부르는 쪽).
순수 함수 + subprocess 실행만 둔다. 모델 호출은 밖에서.
"""
from __future__ import annotations

import ast
import os
import re
import subprocess
import sys
import tempfile

# 글자로 속성 이름을 받아 꺼내는 길이 있는 모듈은 뺀다: operator.attrgetter("__…"), string.Formatter().get_field,
# typing.get_type_hints(글자를 코드로 평가) — 이 길로 __globals__·__import__에 닿을 수 있다 (12/20 점검)
ALLOWED_MODULES = frozenset({
    "math", "cmath", "random", "statistics", "itertools", "functools", "collections", "heapq", "bisect",
    "re", "json", "datetime", "time", "decimal", "fractions", "copy", "textwrap", "array",
})
BANNED_NAMES = frozenset({
    "open", "exec", "eval", "compile", "__import__", "input", "breakpoint", "globals", "locals", "vars", "getattr",
    "setattr", "delattr", "help", "exit", "quit", "memoryview",
})
# 허용 모듈의 속성 중 '다른 모듈'을 가리키는 이름 (re.enum → enum.sys → sys.modules['os']처럼 os에 닿았다, 12-20 점검).
# 허용 목록만으로는 막을 수 없어 기본은 꺼 둔다 (enabled). 켜려면 네트워크·비밀이 없는 따로 된 컨테이너에서 돌릴 것.
def _module_attrs() -> frozenset:
    import importlib
    import types
    names = {"sys", "os", "modules", "builtins", "subprocess", "importlib", "system", "popen"}
    for m in ALLOWED_MODULES:
        try:
            mod = importlib.import_module(m)
        except ImportError:
            continue
        names |= {a for a in dir(mod) if isinstance(getattr(mod, a, None), types.ModuleType)}
    return frozenset(names)


MODULE_ATTRS = _module_attrs()


def enabled() -> bool:
    """CODE_CHECK=on일 때만 돌린다 (기본 off). 같은 컨테이너에서 돌리면 서버 파일과 비밀에 닿을 수 있다."""
    return os.getenv("CODE_CHECK", "off").strip().lower() in ("on", "1", "true", "yes")


TIMEOUT = 3.0
NOFILE = 32
CPU_SEC = 2
MEM_BYTES = 256 * 1024 * 1024
MAX_OUT = 2000
SHOW_LINES = 8           # 실행 결과를 답에 붙일 때 최대 줄 수

_BLOCK = re.compile(r"```(?:python|py|python3)[ \t]*\n(.*?)```", re.S | re.I)
# 줄 끝 주석에 적힌 기대 출력: "# 출력: x", "# 결과: x", "# Output: x", "# → x", "# -> x", "# x" (print 줄만)
_EXPECT = re.compile(r"#\s*(?:출력|결과|실행|output|result|out)(?:\s*(?:결과|값))?\s*[:：]\s*(.+?)\s*$"
                     r"|#\s*(?:→|->|=>)\s*(.+?)\s*$", re.I)


def blocks(answer: str) -> list[tuple[int, int, str]]:
    """[(시작, 끝, 코드)] — 답 속 파이썬 블록."""
    return [(m.start(1), m.end(1), m.group(1)) for m in _BLOCK.finditer(answer or "")]


def safe(code: str) -> tuple[bool, str]:
    """(돌려도 되는가, 이유). 허용 목록 밖이면 돌리지 않는다."""
    try:
        tree = ast.parse(code)
    except SyntaxError as e:
        return False, f"문법 오류: {e.msg} (줄 {e.lineno})"
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            bad = [a.name for a in node.names if a.name.split(".")[0] not in ALLOWED_MODULES]
            if bad:
                return False, f"허용 안 된 모듈 {bad[0]}"
        elif isinstance(node, ast.ImportFrom):
            if (node.module or "").split(".")[0] not in ALLOWED_MODULES or node.level:
                return False, f"허용 안 된 모듈 {node.module}"
        elif isinstance(node, ast.Name) and node.id in BANNED_NAMES:
            return False, f"허용 안 된 이름 {node.id}"
        elif isinstance(node, ast.Attribute) and node.attr in MODULE_ATTRS:
            return False, f"모듈을 거쳐 가는 속성 {node.attr}"
        elif isinstance(node, ast.Attribute) and node.attr.startswith("_"):
            return False, "밑줄로 시작하는 속성"
        elif isinstance(node, ast.Name) and node.id.startswith("__"):
            return False, "밑줄 이름"
        elif isinstance(node, ast.Constant) and isinstance(node.value, (str, bytes)) and (
                "__" in str(node.value) or "{0." in str(node.value) or ".__" in str(node.value)):
            return False, "밑줄 두 개가 든 글자"   # "{0.__class__}".format(...) 같은 글자 속 속성 접근
        elif isinstance(node, (ast.Global, ast.Nonlocal, ast.AsyncFunctionDef, ast.Await)):
            return False, "허용 안 된 문법"
    return True, ""


# 자식 프로세스에서 돌리는 감싸개: print가 어느 줄에서 무엇을 냈는지 적는다 (사용자 코드는 줄 번호를 그대로 쓴다)
_HARNESS = r'''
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
sys.stdout.write(json.dumps({"prints": _rec, "error": err}, ensure_ascii=False))
'''


def _show_last(code: str) -> str:
    """마지막 줄이 값만 있는 식(`sum_of_primes(100)`)이면 파이썬 대화창처럼 그 값을 찍는다. 줄 번호는 그대로.
    (허용 목록 검사가 끝난 뒤에 붙이는 감싸개라 밑줄 이름을 써도 된다)"""
    tree = ast.parse(code)
    last = tree.body[-1] if tree.body else None
    if not isinstance(last, ast.Expr) or (isinstance(last.value, ast.Call) and getattr(last.value.func, "id", "") == "print"):
        return code
    lines = code.split("\n")
    seg = "\n".join(lines[last.lineno - 1:last.end_lineno])
    lines[last.lineno - 1:last.end_lineno] = [f"__v = ({seg.strip()})", "if __v is not None: print(__v)"]
    return "\n".join(lines)


def _limits() -> None:   # 자식 프로세스 안에서 (리눅스)
    import resource
    resource.setrlimit(resource.RLIMIT_CPU, (CPU_SEC, CPU_SEC))
    resource.setrlimit(resource.RLIMIT_AS, (MEM_BYTES, MEM_BYTES))
    resource.setrlimit(resource.RLIMIT_FSIZE, (0, 0))
    resource.setrlimit(resource.RLIMIT_NPROC, (64, 64))
    resource.setrlimit(resource.RLIMIT_NOFILE, (NOFILE, NOFILE))
    os.setsid()


def run(code: str) -> dict:
    """{"ok", "prints": [(줄, 글)], "output", "error", "skipped"}. 허용 목록 밖이면 skipped에 이유."""
    ok, why = safe(code)
    if not ok:
        return {"ok": False, "prints": [], "output": "", "error": why if why.startswith("문법") else "", "skipped": why}
    import json
    with tempfile.TemporaryDirectory() as tmp:
        try:
            p = subprocess.run([sys.executable, "-I", "-S", "-c", _HARNESS], input=_show_last(code), capture_output=True,
                               text=True, timeout=TIMEOUT, cwd=tmp, env={}, preexec_fn=_limits)
        except subprocess.TimeoutExpired:
            return {"ok": False, "prints": [], "output": "", "error": "", "skipped": "시간 초과"}
    try:
        data = json.loads(p.stdout[-200000:] or "{}")
    except ValueError:
        return {"ok": False, "prints": [], "output": "", "error": "", "skipped": "출력을 읽지 못함"}
    prints = [(int(l), t) for l, t in data.get("prints", [])]
    output = "".join(t for _, t in prints)[:MAX_OUT]
    err = data.get("error", "")
    if "MemoryError" in err or (p.returncode and not err):
        return {"ok": False, "prints": prints, "output": output, "error": "", "skipped": "자원 제한"}
    if err.startswith(("NameError", "UnboundLocalError")):   # 정의 안 한 이름(my_object 등)을 쓰는 예시 조각: 판단하지 않는다
        return {"ok": False, "prints": prints, "output": "", "error": "", "skipped": "예시 조각"}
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
