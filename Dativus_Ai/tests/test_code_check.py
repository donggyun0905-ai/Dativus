"""코드 답 실행 확인 — 실제 하위 프로세스로 돌린다 (모델 없음)."""
import pytest

from ai_core import code_check as cc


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


@pytest.mark.parametrize("code", [
    "import os\nprint(os.environ)",
    "open('/etc/passwd').read()",
    "__import__('os').system('id')",
    "print(().__class__.__bases__)",
    "import subprocess",
    "from os import path",
    "eval('1+1')",
    "getattr(print, '__self__')",
    "import operator\nf = operator.attrgetter('__init__.__globals__')",
    "import string\nstring.Formatter().get_field('0.__class__', [1], {})",
    "import typing\nprint(typing)",
    "print('{0.__class__}'.format(1))",
])
def test_unsafe_code_is_not_run(code):
    r = cc.run(code)
    assert r["skipped"] and not r["ok"]


def test_limits_and_no_env(monkeypatch):
    monkeypatch.setenv("SECRET_FOR_TEST", "nope")
    assert cc.run("while True:\n    pass")["skipped"] in ("시간 초과", "자원 제한")
    assert cc.run("x = 'a' * (10 ** 9)\nprint(len(x))")["skipped"] == "자원 제한"
    r = cc.run("import json\nprint(json.dumps({'a': 1}))")
    assert r["ok"] and r["output"] == '{"a": 1}\n'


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


def test_module_hops_to_os_are_rejected():
    """re.enum.sys.modules['os'] 처럼 허용 모듈을 거쳐 os에 닿는 길 (12-20 점검에서 뚫림)."""
    from ai_core import code_check as cc
    for code in ("import re\nprint(re.enum.sys.modules['os'].getcwd())",
                 "import json\nprint(json.codecs.sys)",
                 "import statistics\nprint(statistics.sys)",
                 "import collections\nprint(collections.abc.sys)"):
        ok, why = cc.safe(code)
        assert not ok, code


def test_off_by_default(monkeypatch):
    from ai_core import code_check as cc
    monkeypatch.delenv("CODE_CHECK", raising=False)
    assert cc.enabled() is False
