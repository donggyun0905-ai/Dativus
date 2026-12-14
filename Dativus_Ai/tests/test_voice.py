import asyncio
import json

from ai_core import voice


def write_tones(tmp_path):
    p = tmp_path / "tones.json"
    p.write_text(json.dumps({
        "params": {"streaming_mode": True, "batch_size": 1},
        "default": "평소",
        "tones": {
            "평소": {"ref_audio_path": "/srv/voice/ref/normal.mp3", "prompt_text": "찾았어."},
            "신남": {"ref_audio_path": "/srv/voice/ref/happy.mp3", "prompt_text": "와, 진짜 다 끝났네!",
                    "params": {"speed_factor": 1.1}},
        },
    }, ensure_ascii=False), encoding="utf-8")
    return str(p)


def test_허락된_계정만():
    assert voice.is_allowed("u-1", "u-1, u-2")
    assert voice.is_allowed("u-2", "u-1,u-2")
    assert not voice.is_allowed("u-3", "u-1,u-2")
    assert not voice.is_allowed("", "u-1")
    assert not voice.is_allowed("u-1", "")


def test_tones_파일이_없으면_꺼짐(tmp_path):
    assert voice.load_tones(str(tmp_path / "없음.json")) == {}
    (tmp_path / "빈.json").write_text('{"tones": {}}', encoding="utf-8")
    assert voice.load_tones(str(tmp_path / "빈.json")) == {}


def test_감정_고르기와_요청(tmp_path):
    cfg = voice.load_tones(write_tones(tmp_path))
    assert voice.pick_tone(cfg, "신남") == "신남"
    assert voice.pick_tone(cfg, "없는감정") == "평소"
    assert voice.pick_tone(cfg, None) == "평소"

    b = voice.build_request(cfg, "다 됐어!", "신남")
    assert b["ref_audio_path"].endswith("happy.mp3")
    assert b["prompt_text"] == "와, 진짜 다 끝났네!"
    assert b["text_lang"] == "ko" and b["prompt_lang"] == "ko"
    assert b["streaming_mode"] is True and b["batch_size"] == 1   # 공통 설정
    assert b["speed_factor"] == 1.1                               # 감정별 설정


def test_글_다듬기():
    assert voice.clean_text("  안녕\n  반가워  ") == "안녕 반가워"
    assert len(voice.clean_text("가" * 1000)) == voice.MAX_TEXT
    assert voice.clean_text("") == ""


def test_캐시_키는_설정이_바뀌면_달라진다(tmp_path):
    cfg = voice.load_tones(write_tones(tmp_path))
    a = voice.build_request(cfg, "안녕", "평소")
    assert voice.cache_key(a) == voice.cache_key(dict(a))
    assert voice.cache_key(a) != voice.cache_key(voice.build_request(cfg, "안녕", "신남"))
    assert voice.cache_key(a) != voice.cache_key({**a, "batch_size": 4})


def test_status는_허락된_계정에만_켜짐(tmp_path, monkeypatch):
    monkeypatch.setenv("VOICE_TONES_FILE", write_tones(tmp_path))
    monkeypatch.setenv("VOICE_URL", "http://host.docker.internal:9880")
    monkeypatch.setenv("VOICE_ALLOWED_USERS", "me")
    assert voice.status("me") == {"enabled": True, "tones": ["평소", "신남"], "default": "평소"}
    assert voice.status("other") == {"enabled": False}
    monkeypatch.setenv("VOICE_URL", "")
    assert voice.status("me") == {"enabled": False}


def test_캐시에_있으면_서버를_안_부른다(tmp_path, monkeypatch):
    monkeypatch.setenv("VOICE_CACHE_DIR", str(tmp_path))
    monkeypatch.setenv("VOICE_URL", "http://127.0.0.1:1")   # 부르면 연결 실패
    body = {"text": "안녕"}
    (tmp_path / f"{voice.cache_key(body)}.wav").write_bytes(b"RIFFdata")

    async def collect():
        return b"".join([c async for c in voice.stream(body)])

    assert asyncio.run(collect()) == b"RIFFdata"
