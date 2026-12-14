# Dati 목소리 서버 (CPU). GPT-SoVITS(MIT) v2Pro 코드 + 학습한 Dati 목소리.
# 코드는 공식 저장소의 고정 커밋을 받는다: 학습·시험에 쓴 코드와 같은 TTS.py(스트리밍 지원).
#   (태그 20250606v2pro에는 스트리밍이 없어서 첫 소리 = 전체였다)
# 모델 파일은 저장소·이미지에 넣지 않고 볼륨으로 붙인다 (models/ → 기본 모델, voice/ → Dati 목소리)
FROM python:3.10-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
        git ffmpeg build-essential cmake libsndfile1 \
    && rm -rf /var/lib/apt/lists/*

ARG GSV_COMMIT=445d18ccce0b4ea7cb6f8c93ff688b662bc61338
WORKDIR /app
RUN git init -q /app && cd /app \
    && git fetch -q --depth 1 https://github.com/RVC-Boss/GPT-SoVITS.git ${GSV_COMMIT} \
    && git checkout -q FETCH_HEAD && rm -rf .git

# CPU용 torch를 먼저 깔고, 나머지는 공식 requirements (GPU용 onnxruntime만 CPU판으로 바꿈)
RUN pip install --no-cache-dir -U pip \
    && pip install --no-cache-dir torch==2.5.1+cpu torchaudio==2.5.1+cpu --extra-index-url https://download.pytorch.org/whl/cpu \
    && sed -i 's/^onnxruntime-gpu.*/onnxruntime/' requirements.txt \
    && pip install --no-cache-dir -r requirements.txt

COPY dati_voice_server.py /app/dati_voice_server.py

ENV GSV_ROOT=/app DATI_VOICE=/voice VOICE_DEVICE=cpu VOICE_PORT=9880 PYTHONUNBUFFERED=1
EXPOSE 9880
# 기본 모델 폴더를 볼륨(/models)으로 붙인 뒤 서버 시작
CMD ["bash", "-c", "rm -rf /app/GPT_SoVITS/pretrained_models && ln -sfn /models /app/GPT_SoVITS/pretrained_models && exec python dati_voice_server.py"]
