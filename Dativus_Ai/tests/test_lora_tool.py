"""lora/ 학습 도구의 자료 다루기 (torch 없이 되는 부분). 합치기와 학습은 12/24에 작은 모델로 끝까지 돌려 확인했다 (lora/README.md)."""
import importlib.util
import json
import pathlib
import subprocess
import sys

import pytest

from ai_core import local_only, training_data

LORA = pathlib.Path(__file__).resolve().parents[2] / "lora"
if not LORA.exists():
    pytest.skip("학습 도구가 없는 곳", allow_module_level=True)
spec = importlib.util.spec_from_file_location("lora_train", LORA / "train.py")
train = importlib.util.module_from_spec(spec)
spec.loader.exec_module(train)


def test_reads_file_from_screen(tmp_path):
    f = tmp_path / "d.jsonl"
    rows = [{"question": f"질문 {i}", "answer": "답이에요"} for i in range(12)]
    f.write_text(training_data.to_jsonl(rows + rows[:3], local_only._BASE), encoding="utf-8")
    got = train.load(f)
    assert len(got) == 12 and got[0]["messages"][0]["content"] == local_only._BASE


@pytest.mark.parametrize("line", ["{}", "글", '{"messages": [{"role": "user", "content": "x"}]}'])
def test_wrong_file_is_explained(tmp_path, line):
    f = tmp_path / "d.jsonl"
    f.write_text(line, encoding="utf-8")
    with pytest.raises(SystemExit, match="1번째 줄"):
        train.load(f)


def test_same_question_never_on_both_sides():
    rows = [{"messages": [{}, {"content": f"질문: {i // 2}번?"}, {"content": str(i)}]} for i in range(60)]
    a, b = train.split(rows)
    q = lambda rs: {r["messages"][1]["content"] for r in rs}
    assert len(a) + len(b) == 60 and len(q(b)) == 3 and not q(a) & q(b)


def test_practice_uses_real_prompt(tmp_path):
    f = tmp_path / "p.jsonl"
    subprocess.run([sys.executable, str(LORA / "make_practice.py"), str(f)], check=True, capture_output=True)
    rows = train.load(f)
    assert len(rows) >= train.MIN_PRACTICE and rows[0]["messages"][0]["content"] == local_only._BASE
    assert json.loads(f.read_text(encoding="utf-8").splitlines()[0])["messages"][2]["content"].endswith("까악!")
