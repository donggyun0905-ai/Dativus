# 서버에서 LoRA를 모델 파일에 합치는 도구 (server.sh가 만든다). 네트워크 없이 돈다
FROM python:3.11-slim
RUN pip install -q --no-cache-dir gguf==0.19.0 numpy==2.4.6 safetensors==0.8.0
COPY merge.py /opt/merge.py
