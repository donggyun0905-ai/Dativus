# 큰 ERD·파이프라인 시험

작은 예시로는 안 보이는 문제를 찾는다. `ddlRead.js`·`ddlEdit.js`·`gymErd.js`·`sql_ask.py`·`sql_label.py`를 고치면 돌린다.

```bash
node tools/big-erd/make.mjs <씨앗> 100 /tmp/made [2|3]     # 표 20~65개 ERD를 정답·질문과 함께 (2, 3은 다른 말투)
node tools/big-erd/erd.mjs /tmp/out /tmp/made/*.json       # 읽기·배치·무작위 고침·내보내기·연습장. 실제 프로그램의 .sql도 받는다
node tools/big-erd/tell.mjs /tmp/out                       # 모아 보기
python -m evalset.big_check read /tmp/made /tmp/out        # 서버가 읽은 것
PG=… python -m evalset.big_check ask /tmp/made /tmp/out    # SQL 짜기 (자료를 채운 PostgreSQL에서 채점)
node tools/pipe-diff/big.mjs 5 100 /tmp/made /tmp/pipes    # 상자 20~60개 파이프라인
python tools/pipe-diff/big.py /tmp/pipes                   # 나온 파이썬을 두 번 돌려 화면과 견주기
```

node tools/big-erd/marts.mjs /tmp/made/*.json 는 분석용 표 설계(`mart.js`)를 원본과 견준다. 아무 말 없이 “끝”만 나오면 모두 같은 것.

한꺼번에 여러 개를 돌리면 서버가 버거워진다. 도커에 `--cpus 6 --cpu-shares 128`을 걸고 3개씩만.
실제 프로그램의 ERD는 저장소에 넣지 않는다 (저마다 라이선스가 다르다).

## 데이터 지킴이

- `quality.mjs <ERD 파일 …>`: 표를 57일 치로 불려, 멀쩡한 7일에 울리지 않는지(헛울림)와 사고 열 가지를 잡는지(놓침)를 센다. 마지막 `끝` 줄은 표, 멀쩡한 검사, 헛울림, 사고, 잡은 사고 수.
- `quality.py`: 줄 수와 합계의 “평소” 폭만 따로, 가게 수백 곳을 흉내 내어 통계로 잰다.
