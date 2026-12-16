import asyncio

from ai_core import voice


def test_허락된_계정만():
    assert voice.is_allowed("u-1", "u-1, u-2")
    assert voice.is_allowed("u-2", "u-1,u-2")
    assert not voice.is_allowed("u-3", "u-1,u-2")
    assert not voice.is_allowed("", "u-1")
    assert not voice.is_allowed("u-1", "")


def test_감정_고르기():
    assert voice.pick_emotion("신남") == "신남"
    assert voice.pick_emotion("sad") == "슬픔"          # Dati 인격 이름
    assert voice.pick_emotion("Yandere") == "얀데레"
    assert voice.pick_emotion("default") == "평소"
    assert voice.pick_emotion("없는감정") == "평소"
    assert voice.pick_emotion(None) == "평소"


def test_글_다듬기():
    assert voice.clean_text("  안녕\n  반가워  ") == "안녕 반가워"
    assert len(voice.clean_text("가" * 1000)) == voice.MAX_TEXT
    assert voice.clean_text("") == ""


def test_캐시_키(monkeypatch):
    a = voice.cache_key("안녕", "평소")
    assert a == voice.cache_key("안녕", "평소")
    assert a != voice.cache_key("안녕", "신남")
    monkeypatch.setenv("VOICE_MODEL_TAG", "v2")             # 다시 학습하면 예전 소리를 안 쓴다
    assert a != voice.cache_key("안녕", "평소")


def test_status는_허락된_계정에만_켜짐(monkeypatch):
    monkeypatch.setenv("VOICE_URL", "http://dati-voice:9880")
    monkeypatch.setenv("VOICE_ALLOWED_USERS", "me")
    s = voice.status("me")
    assert s["enabled"] is True and s["default"] == "평소" and "얀데레" in s["emotions"]
    assert voice.status("other") == {"enabled": False}
    monkeypatch.setenv("VOICE_URL", "")
    assert voice.status("me") == {"enabled": False}


def test_캐시에_있으면_서버를_안_부른다(tmp_path, monkeypatch):
    monkeypatch.setenv("VOICE_CACHE_DIR", str(tmp_path))
    monkeypatch.setenv("VOICE_URL", "http://127.0.0.1:1")   # 부르면 연결 실패
    (tmp_path / f"{voice.cache_key('안녕', '평소')}.wav").write_bytes(b"RIFFdata")

    async def collect():
        return b"".join([c async for c in voice.stream("안녕", "평소")])

    assert asyncio.run(collect()) == b"RIFFdata"
