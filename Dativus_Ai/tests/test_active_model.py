import pytest

from ai_core import active_model as am


@pytest.fixture
def setup(monkeypatch, tmp_path):
    monkeypatch.setenv("LOCAL_LLM_MODEL", "qwen2.5:3b")
    monkeypatch.setattr(am, "FILE", tmp_path / "active_model")
    monkeypatch.setattr(am, "_installed", lambda url: {"qwen2.5:3b", "dati-v1"})
    am.name.cache_clear()
    yield am.FILE
    am.name.cache_clear()


def test_no_file_uses_base(setup):
    assert am.name() == "qwen2.5:3b"


def test_switch_on(setup):
    setup.write_text("dati-v1\n")
    assert am.name() == "dati-v1"


@pytest.mark.parametrize("text", ["dati-v2", "", "qwen2.5:72b", "../x", "dati-v1; rm", "dati-"])
def test_wrong_or_missing_falls_back(setup, text):
    setup.write_text(text)
    assert am.name() == "qwen2.5:3b"


def test_ollama_down_falls_back(setup, monkeypatch):
    setup.write_text("dati-v1")
    monkeypatch.undo()
    monkeypatch.setenv("LOCAL_LLM_MODEL", "qwen2.5:3b")
    monkeypatch.setattr(am, "FILE", setup)
    monkeypatch.setattr(am.time, "sleep", lambda s: None)
    monkeypatch.setenv("OLLAMA_BASE_URL", "http://127.0.0.1:1")
    assert am.name() == "qwen2.5:3b"
