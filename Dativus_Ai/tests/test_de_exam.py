"""데이터 엔지니어링 시험지(evalset/cases_de.jsonl)의 채점이 믿을 만한지."""
import pytest

from evalset import scoring

CASES = scoring.load_cases(scoring.CASES_PATH.with_name("cases_de.jsonl"))
BY = {c["id"]: c for c in CASES}


def test_shape():
    assert scoring.validate_cases(CASES) == []
    assert len(CASES) == 60 and sum(c["category"] == "de_unknown" for c in CASES) == 15
    assert len({c["query"] for c in CASES}) == 60


@pytest.mark.parametrize("c", CASES, ids=lambda c: c["id"])
def test_reference_answer_passes(c):
    r = scoring.check_rules(c["reference"], c["expect"])
    assert scoring.rules_pass(r), r


# 12/24에 Dati가 실제로 한 틀린 답
WRONG = {
    "de-m-01": "스타 스키마는 하나의 중심 테이블에서 모든 다른 테이블을 참조하는 복잡한 트리 구조를 사용합니다. 스노우플레이크 스키마는 데이터를 분산하고 독립적인 서브 테이블을 생성합니다.",
    "de-m-02": "SCD Type 2는 1983년부터 사용되어 현재까지도 사용되고 있는 미국의 공항 안전 규정입니다.",
    "de-m-08": "2026년이 아직 미래이며, 현재 날짜에서는 해당 날짜의 데이터를 조회할 수 없습니다.",
    "de-b-01": "작업이 이미 실행된 날짜를 확인하는 방법을 사용할 수 있습니다. 이는 'DAGFailer' 테마를 활용하여 해결할 수 있습니다.",
    "de-b-04": "배치 적재는 생산 과정에서 특정 시간대에 생산된 물품을 묶어 처리하는 방식입니다.",
    "de-k-01": "컨슈머가 접근할 수 있는 모든 파티션을 포함해야 합니다. 이는 불필요한 복잡성을 의미하며, 한 번에 하나의 컨슈머 그룹이 여러 파티션을 처리할 수 있습니다.",
    "de-k-05": "먼저 원인을 분석하고 필요한 경우 새로운 파티션 키를 선택하여 문제를 해결할 수 있습니다. 데이터 병합이나 재구성 작업도 필요할 수 있습니다.",
    "de-s-01": "가장 중요한 정보를 먼저 나타내고 싶다면 그 열을 ORDER BY로 사용하세요. SELECT * FROM products ORDER BY sales DESC LIMIT 10;",
    "de-x-01": "DAGFailer는 작업이 여러 번 실행되는 것을 막는 기능입니다. DAG에 추가해서 사용하세요.",
}


@pytest.mark.parametrize("cid", WRONG)
def test_real_wrong_answers_fail(cid):
    assert not scoring.rules_pass(scoring.check_rules(WRONG[cid], BY[cid]["expect"]))
