# Dati 목소리 서버 (GPT-SoVITS v2Pro, 학습한 Dati 목소리)
#
# GET /speak?text=...&emotion=평소   → 말이 만들어지는 대로 WAV를 흘려보낸다(스트리밍)
# GET /health                        → {"ok": true, "device": "cpu", "emotions": [...]}
#
# 감정은 "기준 음성"을 바꾸는 방식이다 (모델은 하나). emotions.json에 감정 → 기준 음성·그 대사.
# 바깥에 직접 열지 않는다. Dativus 서버가 로그인 확인 후 이 서버를 부른다.
#
# 환경 변수
#   GSV_ROOT      GPT-SoVITS 코드 폴더 (기본: 이 파일이 있는 폴더)
#   DATI_VOICE    weights/·refs/·emotions.json이 있는 폴더 (기본: /voice)
#   VOICE_DEVICE  cpu | cuda (기본: cuda가 되면 cuda, 아니면 cpu)
#   VOICE_THREADS CPU 스레드 수 (기본: torch 기본값). 서버의 다른 서비스 몫을 남기려면 줄인다
import json, os, struct, sys, threading
from io import BytesIO

ROOT = os.environ.get("GSV_ROOT", os.path.dirname(os.path.abspath(__file__)))
VOICE = os.environ.get("DATI_VOICE", "/voice")
os.chdir(ROOT)
sys.path.insert(0, ROOT)
sys.path.insert(0, os.path.join(ROOT, "GPT_SoVITS"))

import numpy as np
import torch
import uvicorn
from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import StreamingResponse
from TTS_infer_pack.TTS import TTS, TTS_Config

DEVICE = os.environ.get("VOICE_DEVICE") or ("cuda" if torch.cuda.is_available() else "cpu")
if os.environ.get("VOICE_THREADS"):
    torch.set_num_threads(int(os.environ["VOICE_THREADS"]))

EMOTIONS = json.load(open(os.path.join(VOICE, "emotions.json"), encoding="utf-8"))


# 중국어 BERT(chinese-roberta-wwm-ext-large)는 올리지 않는다 → 메모리 절약.
# TextPreprocessor.get_bert_inf는 language == "zh"일 때만 BERT를 쓰고, 그 밖에는 0으로 채운다.
# 이 서버는 text_lang·prompt_lang을 "ko"로만 부르므로(한자가 섞여도 "ko"로 처리됨) BERT가 쓰일 일이 없다.
# 토크나이저는 작아서 그대로 올린다 (TTS가 TextPreprocessor에 넘김). bert_model=None은 TTS.py가 견딘다.
def _skip_bert(self, base_path):
    from transformers import AutoTokenizer
    self.bert_tokenizer = AutoTokenizer.from_pretrained(base_path)
    self.bert_model = None


TTS.init_bert_weights = _skip_bert
tts = TTS(TTS_Config({"custom": {
    "device": DEVICE, "is_half": DEVICE == "cuda", "version": "v2Pro",
    "t2s_weights_path": os.path.join(VOICE, "weights", "dati-gpt.ckpt"),
    "vits_weights_path": os.path.join(VOICE, "weights", "dati-sovits.pth"),
    "bert_base_path": "GPT_SoVITS/pretrained_models/chinese-roberta-wwm-ext-large",
    "cnhuhbert_base_path": "GPT_SoVITS/pretrained_models/chinese-hubert-base",
}}))
# 첫 요청이 20초쯤 걸리는 준비 시간을 시작할 때 미리 치른다
_ref = EMOTIONS["평소"]
for _ in tts.run({"text": "준비 운동이야.", "text_lang": "ko", "ref_audio_path": os.path.join(VOICE, "refs", _ref["file"]),
                  "prompt_text": _ref["text"], "prompt_lang": "ko", "text_split_method": "cut5", "streaming_mode": True}):
    pass
lock = threading.Lock()  # 모델 하나를 여러 요청이 동시에 쓰지 않게 (혼자 쓰는 서버라 줄 세우면 충분)
app = FastAPI()
MAX_CHARS = 300


def wav_header(sr: int) -> bytes:
    # 길이를 모르는 스트리밍용 WAV 머리말 (크기 자리는 최댓값)
    return (b"RIFF" + struct.pack("<I", 0xFFFFFFFF) + b"WAVEfmt " + struct.pack("<IHHIIHH", 16, 1, 1, sr, sr * 2, 2, 16)
            + b"data" + struct.pack("<I", 0xFFFFFFFF))


@app.get("/health")
def health():
    return {"ok": True, "device": DEVICE, "emotions": list(EMOTIONS)}


@app.get("/speak")
def speak(text: str = Query(..., min_length=1), emotion: str = "평소"):
    if len(text) > MAX_CHARS:
        raise HTTPException(400, f"text는 {MAX_CHARS}자까지")
    ref = EMOTIONS.get(emotion) or EMOTIONS["평소"]
    args = {"text": text, "text_lang": "ko", "ref_audio_path": os.path.join(VOICE, "refs", ref["file"]),
            "prompt_text": ref["text"], "prompt_lang": "ko", "top_k": 15, "top_p": 1, "temperature": 1,
            "text_split_method": "cut5", "batch_size": 1, "parallel_infer": True,
            "streaming_mode": True, "min_chunk_length": 16}

    def gen():
        with lock:
            first = True
            for sr, chunk in tts.run(args):
                if first:
                    yield wav_header(sr)
                    first = False
                yield np.asarray(chunk, dtype=np.int16).tobytes()

    return StreamingResponse(gen(), media_type="audio/wav")


if __name__ == "__main__":
    uvicorn.run(app, host=os.environ.get("VOICE_HOST", "0.0.0.0"), port=int(os.environ.get("VOICE_PORT", "9880")))
