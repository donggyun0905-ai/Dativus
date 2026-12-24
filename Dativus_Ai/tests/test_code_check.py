"""코드 답 실행 확인 — 실제 하위 프로세스로 돌린다 (모델 없음)."""
import importlib.util
import pathlib

import pytest

from ai_core import code_check as cc

_RUNNER = pathlib.Path(__file__).resolve().parents[2] / "sandbox/runner.py"
if not _RUNNER.exists():
    pytest.skip("샌드박스 소스가 없는 곳", allow_module_level=True)
_spec = importlib.util.spec_from_file_location("sandbox_runner", _RUNNER)
runner = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(runner)


@pytest.fixture(autouse=True)
def direct(monkeypatch):
    """소켓 대신 샌드박스 코드를 바로 부른다."""
    monkeypatch.setattr(cc, "_ask", runner.run_code)


def ans(code, before="뒤집는 법이에요.\n", after="\n끝."):
    return f"{before}```python\n{code}\n```{after}"


def test_wrong_output_comment_is_fixed_and_output_shown():
    code = "a = [1, 2, 3]\nb = a[::-1]\nprint(a)  # 출력: [3, 2, 1]\nprint(b)  # 출력: [3, 2, 1]"
    r = cc.check(ans(code))
    assert r["ran"] == 1 and r["fixed"] == 1 and not r["errors"]
    assert "print(a)  # 출력: [1, 2, 3]" in r["answer"] and "print(b)  # 출력: [3, 2, 1]" in r["answer"]
    assert "실행해 본 출력:\n```\n[1, 2, 3]\n[3, 2, 1]\n```" in r["answer"] and r["answer"].endswith("끝.")


def test_arrow_comment_and_sum():
    code = "print(sum(p for p in range(2, 101) if all(p % d for d in range(2, int(p ** 0.5) + 1))))  # → 1061"
    r = cc.check(ans(code))
    assert "# → 1060" in r["answer"] and r["fixed"] == 1


def test_error_is_reported():
    r = cc.check(ans("x = [1, 2]\nprint(x[5])"))
    assert r["errors"] and r["errors"][0][1].startswith("IndexError") and "(줄 2)" in r["errors"][0][1]
    assert "실행해 본 출력" not in r["answer"]


@pytest.mark.parametrize("code", ["import os\nprint(os.environ)", "open('/etc/passwd').read()", "import subprocess", "from os import path",
                                  "import numpy as np\nprint(np)", "name = input()", "eval('1+1')", "from . import x"])
def test_meaningless_there_is_not_sent(code, monkeypatch):
    monkeypatch.setattr(cc, "_ask", lambda c: pytest.fail("보내면 안 된다"))
    r = cc.run(code)
    assert r["skipped"] and not r["ok"]


def test_limits_and_no_env(monkeypatch):
    monkeypatch.setenv("SECRET_FOR_TEST", "nope")
    assert cc.run("while True:\n    pass")["skipped"] in ("시간 초과", "자원 제한")
    assert cc.run("x = 'a' * (10 ** 9)\nprint(len(x))")["skipped"] == "자원 제한"
    assert cc.run("while True:\n    print('a' * 1000)")["skipped"]
    r = cc.run("import re\nprint(dict(re.enum.sys.modules['os'].environ).get('SECRET_FOR_TEST'))")   # 빠져나가도 비밀이 없다
    assert r["output"] == "None\n"
    r = cc.run("import json\nprint(json.dumps({'a': 1}))")
    assert r["ok"] and r["output"] == '{"a": 1}\n'


def test_common_answer_shapes_run():
    code = ("from dataclasses import dataclass\n\n@dataclass\nclass P:\n    x: int\n    _y: int = 2\n\n    def __str__(self):\n"
            "        return f'{self.x},{self._y}'\n\nif __name__ == '__main__':\n    print(P(1))")
    assert cc.run(code)["output"] == "1,2\n"


def test_non_python_and_unsafe_blocks_left_alone():
    text = "```sql\nSELECT 1;\n```\n```python\nimport pandas as pd\nprint(pd)\n```"
    r = cc.check(text)
    assert r["answer"] == text and r["ran"] == 0


def test_syntax_error_counts_as_error():
    r = cc.check(ans("def f(:\n    pass"))
    assert r["errors"] and r["errors"][0][1].startswith("문법 오류")


def test_more_comment_forms_and_last_expression_value():
    r = cc.check(ans("x = [1, 2]\nprint(x[::-1])  # 출력 결과: [1, 2]"))
    assert "# 출력 결과: [2, 1]" in r["answer"] and r["fixed"] == 1
    code = "def s(n):\n    return sum(range(n + 1))\n\ns(100)"
    r = cc.check(ans(code))
    assert "실행해 본 출력:\n```\n5050\n```" in r["answer"] and code in r["answer"]   # 답의 코드는 그대로
    assert cc.run("x = 1\nx.bit_length()")["output"] == "1\n"
    assert cc.run("[].append(1)")["output"] == ""   # None은 찍지 않는다


def test_fragment_with_undefined_names_is_not_judged():
    r = cc.check(ans("value = my_object[my_key]\nprint(value)"))
    assert r["ran"] == 0 and not r["errors"] and "실행해 본" not in r["answer"]


def test_sandbox_down_leaves_answer_alone(monkeypatch):
    def down(code):
        raise ConnectionRefusedError
    monkeypatch.setattr(cc, "_ask", down)
    a = ans("print(1)  # 출력: 2")
    r = cc.check(a)
    assert r["answer"] == a and r["ran"] == 0 and not r["errors"]


def test_off_without_flag_or_socket(monkeypatch, tmp_path):
    monkeypatch.delenv("CODE_CHECK", raising=False)
    assert cc.enabled() is False
    monkeypatch.setenv("CODE_CHECK", "on")
    monkeypatch.setattr(cc, "SOCK", str(tmp_path / "none.sock"))
    assert cc.enabled() is False


def test_socket_roundtrip(monkeypatch, tmp_path):
    """진짜 소켓으로 주고받기. 잘못된 요청이 와도 다음 요청을 받는다."""
    import socket
    import threading
    monkeypatch.undo()
    path = str(tmp_path / "s.sock")
    monkeypatch.setattr(runner, "SOCK", path)
    monkeypatch.setattr(cc, "SOCK", path)
    threading.Thread(target=runner.serve, daemon=True).start()
    for _ in range(100):
        if __import__("os").path.exists(path):
            break
        __import__("time").sleep(0.02)
    __import__("time").sleep(0.1)
    with socket.socket(socket.AF_UNIX) as s:
        s.connect(path)
        s.sendall(b"nonsense\n")
    assert cc.run("print('가나다')")["output"] == "가나다\n"
    assert cc.run("#" + "가" * 20000)["skipped"] == "코드가 너무 김"


def test_server_never_runs_code_itself():
    src = pathlib.Path(cc.__file__).read_text(encoding="utf-8")
    assert "subprocess" not in src and "exec(" not in src.replace('"exec"', "")
