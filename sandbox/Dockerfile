FROM python:3.11-slim
RUN mkdir -m 700 /run/sandbox
COPY runner.py /opt/runner.py
CMD ["python", "-I", "/opt/runner.py"]
