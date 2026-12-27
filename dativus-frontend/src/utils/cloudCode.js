// 배포 연습장의 설정 → 작은 데이터 플랫폼의 Terraform 꾸러미와 GitHub Actions (순수 함수). 진짜 계정에는 사람이 적용한다
export const CLOUD = { name: 'shop', dbClass: 'db.t4g.micro', dbGb: 20, multi: false, protect: true, encrypted: true, backup: 7, publicDb: false, publicLake: false, versioning: true, nat: false, cpu: 0.5, mem: 1, runs: 1, minutes: 20, budget: 50, state: 's3', secrets: 'managed' };
const yes = (b) => (b ? 'true' : 'false'), id = (s) => s.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 20) || 'shop';

const VERSIONS = (c) => `terraform {
  required_version = ">= 1.11"
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 6.0" }
  }
${c.state === 's3' ? `
  # 지금 무엇이 만들어져 있는지 적어 둔 장부. 여럿이 함께 쓰고, 동시에 고치지 못하게 잠근다
  backend "s3" {
    bucket       = "${id(c.name)}-tfstate-CHANGE-ME" # README의 1번에서 먼저 만든다. 이름은 세상에 하나뿐이어야 한다
    key          = "data-platform/terraform.tfstate"
    region       = "ap-northeast-2"
    encrypt      = true
    use_lockfile = true
  }
` : '  # 장부(terraform.tfstate)가 이 컴퓨터에만 있다. 잃어버리면 Terraform은 이미 만든 것을 모른다\n'}}

provider "aws" {
  region = "ap-northeast-2"
  default_tags { tags = { project = var.name, managed_by = "terraform" } } # 비용을 이름표로 나눠 볼 수 있게
}
`;
const VARS = (c) => `variable "name" {
  type    = string
  default = "${id(c.name)}"
}
variable "bucket_suffix" {
  type        = string
  description = "버킷 이름은 세상에 하나뿐이어야 해서 붙이는 꼬리표 (예: 계정 번호 뒤 6자리)"
}
variable "alert_email" {
  type        = string
  description = "비용이 넘으면 알릴 주소"
}
variable "image" {
  type        = string
  default     = "public.ecr.aws/docker/library/python:3.12-slim"
  description = "날마다 돌릴 작업의 이미지. 처음에는 빈 이미지고, 배포할 때 GitHub Actions가 새로 만든 것의 다이제스트를 넘긴다"
}
${c.secrets === 'code' ? `variable "db_password" {
  type    = string
  default = "CHANGE-ME" # 위험: 코드에 적은 비밀번호는 저장소의 기록에 영원히 남는다
}
` : ''}`;
const NETWORK = (c) => `data "aws_availability_zones" "here" { state = "available" }

resource "aws_vpc" "main" {
  cidr_block           = "10.20.0.0/16"
  enable_dns_support   = true
  enable_dns_hostnames = true
}
resource "aws_internet_gateway" "main" { vpc_id = aws_vpc.main.id }

# 바깥과 닿는 자리 둘, 안쪽 자리 둘. DB는 안쪽에 둔다
resource "aws_subnet" "public" {
  count             = 2
  vpc_id            = aws_vpc.main.id
  cidr_block        = cidrsubnet(aws_vpc.main.cidr_block, 8, count.index)
  availability_zone = data.aws_availability_zones.here.names[count.index]
}
resource "aws_subnet" "private" {
  count             = 2
  vpc_id            = aws_vpc.main.id
  cidr_block        = cidrsubnet(aws_vpc.main.cidr_block, 8, 10 + count.index)
  availability_zone = data.aws_availability_zones.here.names[count.index]
}
resource "aws_route_table" "public" {
  vpc_id = aws_vpc.main.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.main.id
  }
}
resource "aws_route_table_association" "public" {
  count          = 2
  subnet_id      = aws_subnet.public[count.index].id
  route_table_id = aws_route_table.public.id
}
${c.nat ? `
# 안쪽에서 바깥으로 나가는 문. 켜 두기만 해도 시간마다 돈이 든다
resource "aws_eip" "nat" { domain = "vpc" }
resource "aws_nat_gateway" "main" {
  allocation_id = aws_eip.nat.id
  subnet_id     = aws_subnet.public[0].id
  depends_on    = [aws_internet_gateway.main]
}
resource "aws_route_table" "private" {
  vpc_id = aws_vpc.main.id
  route {
    cidr_block     = "0.0.0.0/0"
    nat_gateway_id = aws_nat_gateway.main.id
  }
}
resource "aws_route_table_association" "private" {
  count          = 2
  subnet_id      = aws_subnet.private[count.index].id
  route_table_id = aws_route_table.private.id
}
` : ''}
resource "aws_security_group" "job" {
  name_prefix = "\${var.name}-job-"
  description = "Daily job: outbound only"
  vpc_id      = aws_vpc.main.id
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
  lifecycle { create_before_destroy = true }
}
resource "aws_security_group" "db" {
  name_prefix = "\${var.name}-db-"
  description = "PostgreSQL${c.publicDb ? ' open to the internet' : ' from the daily job only'}"
  vpc_id      = aws_vpc.main.id
  ingress {
${c.publicDb ? '    from_port   = 5432\n    to_port     = 5432\n    protocol    = "tcp"\n    cidr_blocks = ["0.0.0.0/0"] # 위험: 온 세상에서 접속을 시도할 수 있다' : '    from_port       = 5432\n    to_port         = 5432\n    protocol        = "tcp"\n    security_groups = [aws_security_group.job.id] # 작업에서만'}
  }
  lifecycle { create_before_destroy = true }
}
`;
const LAKE = (c) => `# 원본을 쌓아 두는 곳
resource "aws_s3_bucket" "lake" {
  bucket = "\${var.name}-lake-\${var.bucket_suffix}"
  lifecycle { prevent_destroy = ${yes(c.protect)} } # ${c.protect ? '지우는 계획이 나오면 Terraform이 멈춘다' : '지우는 계획이 나와도 막지 않는다'}
}
resource "aws_s3_bucket_public_access_block" "lake" {
  bucket                  = aws_s3_bucket.lake.id
  block_public_acls       = ${yes(!c.publicLake)}
  block_public_policy     = ${yes(!c.publicLake)}
  ignore_public_acls      = ${yes(!c.publicLake)}
  restrict_public_buckets = ${yes(!c.publicLake)}
}
resource "aws_s3_bucket_versioning" "lake" {
  bucket = aws_s3_bucket.lake.id
  versioning_configuration { status = "${c.versioning ? 'Enabled' : 'Suspended'}" }
}
resource "aws_s3_bucket_lifecycle_configuration" "lake" {
  bucket = aws_s3_bucket.lake.id
  rule {
    id     = "tidy"
    status = "Enabled"
    filter {}
    noncurrent_version_expiration { noncurrent_days = 30 } # 덮어쓴 옛 것은 30일 뒤 지운다. 안 지우면 몰래 쌓인다
    abort_incomplete_multipart_upload { days_after_initiation = 7 }
  }
}
`;
const DB = (c) => `resource "aws_db_subnet_group" "main" {
  name       = "\${var.name}-db"
  subnet_ids = aws_subnet.${c.publicDb ? 'public' : 'private'}[*].id
}
resource "aws_db_instance" "main" {
  identifier     = "\${var.name}-db"
  engine         = "postgres"
  engine_version = "17"
  instance_class = "${c.dbClass}"
  db_name        = "shop"
  username       = "app"

  ${c.secrets === 'code' ? 'password = var.db_password # 위험: 장부(state)에도 그대로 적힌다' : '# 비밀번호를 AWS가 만들어 Secrets Manager에 넣는다. 코드에도 장부에도 남지 않는다\n  manage_master_user_password = true'}

  allocated_storage     = ${c.dbGb}
  max_allocated_storage = ${c.dbGb * 5} # 차면 저절로 늘어난다. 줄어들지는 않는다
  storage_type          = "gp3"
  storage_encrypted     = ${yes(c.encrypted)}

  multi_az                  = ${yes(c.multi)}
  publicly_accessible       = ${yes(c.publicDb)}
  db_subnet_group_name      = aws_db_subnet_group.main.name
  vpc_security_group_ids    = [aws_security_group.db.id]
  backup_retention_period   = ${c.backup}
  deletion_protection       = ${yes(c.protect)}
  skip_final_snapshot       = ${yes(!c.protect)}
  final_snapshot_identifier = "\${var.name}-db-last"
}
`;
const JOB = (c) => `# 날마다 도는 작업
resource "aws_cloudwatch_log_group" "job" {
  name              = "/\${var.name}/daily"
  retention_in_days = 30 # 안 적으면 영원히 쌓인다
}
resource "aws_ecs_cluster" "main" { name = var.name }

data "aws_iam_policy_document" "ecs" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ecs-tasks.amazonaws.com"]
    }
  }
}
resource "aws_iam_role" "start" { # 켜는 일: 이미지를 받고 기록을 남긴다
  name               = "\${var.name}-job-start"
  assume_role_policy = data.aws_iam_policy_document.ecs.json
}
resource "aws_iam_role_policy_attachment" "start" {
  role       = aws_iam_role.start.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}
resource "aws_iam_role" "job" { # 하는 일: 이 버킷${c.secrets === 'code' ? '만' : '과 DB 비밀번호만'}
  name               = "\${var.name}-job"
  assume_role_policy = data.aws_iam_policy_document.ecs.json
}
data "aws_iam_policy_document" "job" {
  statement {
    actions   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
    resources = ["\${aws_s3_bucket.lake.arn}/*"]
  }
  statement {
    actions   = ["s3:ListBucket"]
    resources = [aws_s3_bucket.lake.arn]
  }
${c.secrets === 'code' ? '' : `  statement {
    actions   = ["secretsmanager:GetSecretValue"]
    resources = aws_db_instance.main.master_user_secret[*].secret_arn
  }
`}}
resource "aws_iam_role_policy" "job" {
  name   = "lake"
  role   = aws_iam_role.job.id
  policy = data.aws_iam_policy_document.job.json
}
resource "aws_ecs_task_definition" "daily" {
  family                   = "\${var.name}-daily"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = ${c.cpu * 1024}
  memory                   = ${c.mem * 1024}
  execution_role_arn       = aws_iam_role.start.arn
  task_role_arn            = aws_iam_role.job.arn
  container_definitions = jsonencode([{
    name  = "daily"
    image = var.image
    environment = [
      { name = "LAKE", value = aws_s3_bucket.lake.bucket },
      { name = "DB_HOST", value = aws_db_instance.main.address }${c.secrets === 'code' ? '' : ',\n      { name = "DB_SECRET", value = try(aws_db_instance.main.master_user_secret[0].secret_arn, "") }'}
    ]
    logConfiguration = {
      logDriver = "awslogs"
      options   = { awslogs-group = aws_cloudwatch_log_group.job.name, awslogs-region = "ap-northeast-2", awslogs-stream-prefix = "daily" }
    }
  }])
}
data "aws_iam_policy_document" "clock" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["scheduler.amazonaws.com"]
    }
  }
}
resource "aws_iam_role" "clock" {
  name               = "\${var.name}-clock"
  assume_role_policy = data.aws_iam_policy_document.clock.json
}
resource "aws_iam_role_policy" "clock" {
  name = "run-daily"
  role = aws_iam_role.clock.id
  policy = jsonencode({ Version = "2012-10-17", Statement = [
    { Effect = "Allow", Action = "ecs:RunTask", Resource = "\${aws_ecs_task_definition.daily.arn_without_revision}:*" },
    { Effect = "Allow", Action = "iam:PassRole", Resource = [aws_iam_role.start.arn, aws_iam_role.job.arn] }
  ] })
}
resource "aws_scheduler_schedule" "daily" {
  name                         = "\${var.name}-daily"
  schedule_expression          = "${c.runs === 1 ? 'cron(0 6 * * ? *)' : `rate(${Math.max(1, Math.round(24 / c.runs))} hours)`}"
  schedule_expression_timezone = "Asia/Seoul"
  flexible_time_window { mode = "OFF" }
  target {
    arn      = aws_ecs_cluster.main.arn
    role_arn = aws_iam_role.clock.arn
    retry_policy { maximum_retry_attempts = 2 }
    ecs_parameters {
      task_definition_arn = aws_ecs_task_definition.daily.arn_without_revision
      launch_type         = "FARGATE"
      network_configuration {
        subnets          = aws_subnet.${c.nat ? 'private' : 'public'}[*].id
        security_groups  = [aws_security_group.job.id]
        assign_public_ip = ${yes(!c.nat)}
      }
    }
  }
}
`;
const REGISTRY = `# 작업의 이미지를 두는 곳
resource "aws_ecr_repository" "app" {
  name                 = "\${var.name}-daily"
  image_tag_mutability = "IMMUTABLE" # 같은 이름표에 다른 것을 덮어쓰지 못하게. 무엇이 돌고 있는지 늘 안다
  image_scanning_configuration { scan_on_push = true }
}
resource "aws_ecr_lifecycle_policy" "app" {
  repository = aws_ecr_repository.app.name
  policy = jsonencode({ rules = [{
    rulePriority = 1
    description  = "최근 20개만 남긴다"
    selection    = { tagStatus = "any", countType = "imageCountMoreThan", countNumber = 20 }
    action       = { type = "expire" }
  }] })
}
`;
const APP = { docker: `FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY daily.py .
RUN useradd --no-create-home app
USER app
CMD ["python", "-u", "daily.py"]
`, req: `boto3>=1.40,<2
psycopg2-binary>=2.9.10,<3
`, dev: `-r requirements.txt
pytest>=8,<10
`, main: `"""날마다 도는 작업: 어제의 원본(JSON 한 줄에 하나)을 S3에서 읽어 PostgreSQL에 넣는다. 같은 날을 다시 돌려도 겹치지 않는다."""
import json
import os
import sys
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo


def clean(lines):
    """읽을 수 있는 것과 없는 것을 나눈다. 버린 것이 몇 개인지 꼭 남긴다"""
    good, bad = [], 0
    for line in lines:
        try:
            row = json.loads(line)
            good.append((int(row["id"]), int(row["amount"]), str(row["at"])))
        except (ValueError, KeyError, TypeError):
            bad += 1
    return good, bad


def save(db, day, rows):
    with db, db.cursor() as cur:  # 지우고 넣기를 한 거래로
        cur.execute("CREATE TABLE IF NOT EXISTS orders (id BIGINT PRIMARY KEY, amount BIGINT NOT NULL, at TIMESTAMPTZ NOT NULL, day DATE NOT NULL)")
        cur.execute("DELETE FROM orders WHERE day = %s", (day,))
        cur.executemany("INSERT INTO orders (id, amount, at, day) VALUES (%s, %s, %s, %s) ON CONFLICT (id) DO UPDATE SET amount = EXCLUDED.amount, at = EXCLUDED.at, day = EXCLUDED.day", [(*r, day) for r in rows])


def connect():
    import psycopg2
    if os.environ.get("DATABASE_URL"):
        return psycopg2.connect(os.environ["DATABASE_URL"])
    import boto3
    secret = json.loads(boto3.client("secretsmanager").get_secret_value(SecretId=os.environ["DB_SECRET"])["SecretString"])
    return psycopg2.connect(host=os.environ["DB_HOST"], dbname="shop", user=secret["username"], password=secret["password"], sslmode="require", connect_timeout=15)


def main():
    import boto3
    day = sys.argv[1] if sys.argv[1:] else (datetime.now(ZoneInfo("Asia/Seoul")) - timedelta(days=1)).strftime("%Y-%m-%d")
    body = boto3.client("s3").get_object(Bucket=os.environ["LAKE"], Key=f"orders/{day}.jsonl")["Body"].read().decode()
    rows, bad = clean(body.splitlines())
    if not rows:
        sys.exit(f"{day}: 넣을 것이 없어요. 원본이 왔는지 보세요")
    save(connect(), day, rows)
    print(f"{day}: {len(rows)}건 넣음, 못 읽은 것 {bad}건")
    if bad > len(rows) * 0.01:
        sys.exit("못 읽은 것이 1%를 넘어요")


if __name__ == "__main__":
    main()
`, test: `import os

import psycopg2

import daily

GOOD = ['{"id": 1, "amount": 1000, "at": "2026-12-25T10:00:00+09:00"}', '{"id": 2, "amount": 2000, "at": "2026-12-25T11:00:00+09:00"}']


def test_읽을_수_없는_줄은_세어_둔다():
    assert daily.clean([*GOOD, "아무 말", '{"id": 3}']) == ([(1, 1000, "2026-12-25T10:00:00+09:00"), (2, 2000, "2026-12-25T11:00:00+09:00")], 2)


def test_두_번_돌려도_겹치지_않는다():
    db = psycopg2.connect(os.environ["DATABASE_URL"])
    rows, _ = daily.clean(GOOD)
    daily.save(db, "2026-12-25", rows)
    daily.save(db, "2026-12-25", rows)
    with db, db.cursor() as cur:
        cur.execute("SELECT COUNT(*), SUM(amount) FROM orders")
        assert cur.fetchone() == (2, 3000)
` };
export const RESTORE_SH = `#!/bin/sh
# 백업에서 되살리기 훈련. 이 컴퓨터의 Docker 안에서만 일어난다. 끝나면 모두 지운다
set -e
N=restore_drill
clean() { docker rm -f \${N}_db \${N}_back >/dev/null 2>&1 || true; docker volume rm \${N}_data \${N}_wal \${N}_base \${N}_new >/dev/null 2>&1 || true; }
clean; trap clean EXIT
sql() { docker exec -i "$1" psql -U postgres -qtA -c "$2"; }
ready() { until docker exec "$1" pg_isready -U postgres >/dev/null 2>&1 && docker exec "$1" psql -U postgres -c 'SELECT 1' >/dev/null 2>&1; do sleep 1; done; }

echo "1. 서비스 DB를 켠다. 바뀐 기록(WAL)을 따로 모은다"
docker run --rm -v \${N}_wal:/wal -v \${N}_base:/base postgres:17-alpine chown postgres /wal /base
docker run -d --name \${N}_db -e POSTGRES_PASSWORD=drill -v \${N}_data:/var/lib/postgresql/data -v \${N}_wal:/wal -v \${N}_base:/base postgres:17-alpine \\
  -c archive_mode=on -c archive_command='test ! -f /wal/%f && cp %p /wal/%f' -c archive_timeout=5 >/dev/null
sleep 4; ready \${N}_db
sql \${N}_db "CREATE TABLE orders (id SERIAL PRIMARY KEY, amount INT, at TIMESTAMPTZ DEFAULT now()); INSERT INTO orders (amount) SELECT 1000 FROM generate_series(1, 1000)"

echo "2. 새벽 백업"
docker exec -u postgres \${N}_db pg_basebackup -D /base/night -X none -c fast
sql \${N}_db "INSERT INTO orders (amount) SELECT 2000 FROM generate_series(1, 500)"
sleep 2; SAFE=$(sql \${N}_db "SELECT now()"); sleep 2
echo "   백업 뒤 주문 500건이 더 들어옴 → 모두 $(sql \${N}_db 'SELECT COUNT(*) FROM orders')건"

echo "3. 사고: 조건을 빠뜨린 DELETE"
sql \${N}_db "DELETE FROM orders"
sql \${N}_db "INSERT INTO orders (amount) SELECT 3000 FROM generate_series(1, 20)"
echo "   아무도 모르는 사이 새 주문 20건 → 지금 $(sql \${N}_db 'SELECT COUNT(*) FROM orders')건"
sql \${N}_db "SELECT pg_switch_wal()" >/dev/null; sleep 7

echo "4. 새벽 백업 + 바뀐 기록으로, 사고 바로 앞($SAFE)까지 되살린 DB를 옆에 하나 더 켠다"
START=$(date +%s)
docker run --rm -v \${N}_base:/base -v \${N}_new:/new postgres:17-alpine sh -c "cp -a /base/night/. /new/ && touch /new/recovery.signal && chown -R postgres /new && chmod 700 /new"
docker run -d --name \${N}_back -v \${N}_new:/var/lib/postgresql/data -v \${N}_wal:/wal:ro postgres:17-alpine \\
  -c restore_command='cp /wal/%f %p' -c recovery_target_time="$SAFE" -c recovery_target_action=promote -c archive_mode=off >/dev/null
ready \${N}_back; until [ "$(sql \${N}_back 'SELECT pg_is_in_recovery()')" = f ]; do sleep 1; done
echo "   되살린 DB: $(sql \${N}_back 'SELECT COUNT(*) FROM orders')건 ($(( $(date +%s) - START ))초 걸림)"

echo "5. 통째로 바꿔 끼우지 않고, 지워진 줄만 가져온다 (사고 뒤의 주문 20건을 지키려고)"
docker exec \${N}_back psql -U postgres -qc "COPY orders TO STDOUT" | docker exec -i \${N}_db psql -U postgres -qc "CREATE TEMP TABLE came (LIKE orders); COPY came FROM STDIN; INSERT INTO orders SELECT * FROM came ON CONFLICT (id) DO NOTHING"
LEFT=$(sql \${N}_db 'SELECT COUNT(*) FROM orders'); echo "   지금 \${LEFT}건, 매출 $(sql \${N}_db 'SELECT SUM(amount) FROM orders')"
[ "$LEFT" = 1520 ] && echo "모두 되살렸어요: 1000 + 500 + 20 = 1520" || { echo "틀렸어요"; exit 1; }
`;
export const DRIFT = `name: drift
on:
  schedule: [{ cron: "17 23 * * *" }] # 날마다 아침 8시 17분 (한국)
  workflow_dispatch:
permissions: { contents: read, id-token: write }
jobs:
  look:
    runs-on: ubuntu-latest
    timeout-minutes: 15
    defaults: { run: { working-directory: infra } }
    env: { TF_IN_AUTOMATION: "1", TF_VAR_bucket_suffix: "\${{ vars.BUCKET_SUFFIX }}", TF_VAR_alert_email: "\${{ vars.ALERT_EMAIL }}" }
    steps:
      - uses: actions/checkout@v5
      - uses: hashicorp/setup-terraform@v3
        with: { terraform_wrapper: false }
      - uses: aws-actions/configure-aws-credentials@v5
        with: { role-to-assume: "\${{ vars.PLAN_ROLE }}", aws-region: ap-northeast-2 }
      - run: terraform init -input=false
      - run: echo "TF_VAR_image=$(terraform output -raw image)" >> "$GITHUB_ENV"
      - name: 누가 화면에서 손으로 바꾼 것이 있으면 빨갛게 (2 = 코드와 다름)
        run: terraform plan -input=false -lock=false -detailed-exitcode
`;
const BUDGET = (c) => `# 한 달 비용이 넘을 것 같으면 메일로 알린다. 막아 주지는 않는다
resource "aws_budgets_budget" "month" {
  name         = "\${var.name}-month"
  budget_type  = "COST"
  limit_amount = "${c.budget}"
  limit_unit   = "USD"
  time_unit    = "MONTHLY"
  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 80
    threshold_type             = "PERCENTAGE"
    notification_type          = "FORECASTED"
    subscriber_email_addresses = [var.alert_email]
  }
}
`;
const OUT = `output "lake" { value = aws_s3_bucket.lake.bucket }
output "db_host" { value = aws_db_instance.main.address }
output "image" { value = var.image }
output "registry" { value = aws_ecr_repository.app.repository_url }
`;
export const WORKFLOW = `name: deploy
on:
  pull_request:
  push:
    branches: [main]
permissions:
  contents: read
  id-token: write # 열쇠를 저장하지 않고, 돌 때마다 잠깐 쓰는 출입증을 받는다 (OIDC)
concurrency:
  group: deploy-\${{ github.ref }}
  cancel-in-progress: \${{ github.event_name == 'pull_request' }} # 적용하는 도중에는 끊지 않는다

jobs:
  test:
    runs-on: ubuntu-latest
    timeout-minutes: 15
    services:
      db:
        image: postgres:17-alpine
        env: { POSTGRES_PASSWORD: test }
        ports: ["5432:5432"]
        options: --health-cmd pg_isready --health-interval 5s --health-retries 10
    steps:
      - uses: actions/checkout@v5
      - uses: actions/setup-python@v6
        with: { python-version: "3.12", cache: pip, cache-dependency-path: "app/requirements*.txt" }
      - run: pip install -r requirements-dev.txt
        working-directory: app
      - run: python -m pytest -q
        working-directory: app
        env: { DATABASE_URL: "postgresql://postgres:test@localhost/postgres" }

  plan:
    needs: test
    if: github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name == github.repository
    runs-on: ubuntu-latest
    timeout-minutes: 15
    defaults: { run: { working-directory: infra } }
    env: { TF_IN_AUTOMATION: "1", TF_VAR_bucket_suffix: "\${{ vars.BUCKET_SUFFIX }}", TF_VAR_alert_email: "\${{ vars.ALERT_EMAIL }}" }
    steps:
      - uses: actions/checkout@v5
      - uses: hashicorp/setup-terraform@v3
        with: { terraform_wrapper: false }
      - uses: aws-actions/configure-aws-credentials@v5
        with: { role-to-assume: "\${{ vars.PLAN_ROLE }}", aws-region: ap-northeast-2 } # 읽기만 하는 역할
      - run: terraform fmt -check && terraform init -input=false && terraform validate
      - run: echo "TF_VAR_image=$(terraform output -raw image)" >> "$GITHUB_ENV" # 지금 돌고 있는 이미지로 견준다
      - run: terraform plan -input=false -lock=false -out=plan.bin
      - name: 지우거나 새로 만드는 것이 있으면 눈에 띄게
        run: |
          terraform show -json plan.bin | jq -r '.resource_changes[] | select(.change.actions | index("delete")) | "⚠️ " + .address + ": " + (.change.actions | join(" → "))' > gone.txt
          if [ -s gone.txt ]; then { echo "### 지워지는 것이 있어요"; cat gone.txt; } | tee -a "$GITHUB_STEP_SUMMARY"; else echo "지워지는 것 없음" >> "$GITHUB_STEP_SUMMARY"; fi

  image:
    needs: test
    if: github.event_name == 'push'
    runs-on: ubuntu-latest
    timeout-minutes: 20
    outputs: { digest: "\${{ steps.push.outputs.digest }}" }
    steps:
      - uses: actions/checkout@v5
      - uses: aws-actions/configure-aws-credentials@v5
        with: { role-to-assume: "\${{ vars.PUSH_ROLE }}", aws-region: ap-northeast-2 } # 이미지만 올릴 수 있는 역할
      - uses: aws-actions/amazon-ecr-login@v2
        id: ecr
      - uses: docker/setup-buildx-action@v3
      - uses: docker/build-push-action@v6
        id: push
        with:
          context: app
          push: true
          tags: "\${{ steps.ecr.outputs.registry }}/\${{ vars.IMAGE_REPO }}:\${{ github.sha }}" # 어느 커밋인지 이름표로 남긴다
          cache-from: type=gha
          cache-to: type=gha,mode=max

  apply:
    needs: image
    if: github.event_name == 'push'
    runs-on: ubuntu-latest
    timeout-minutes: 60
    environment: production # 저장소 설정에서 사람의 승인을 받게 해 둔다
    defaults: { run: { working-directory: infra } }
    env: { TF_IN_AUTOMATION: "1", TF_VAR_bucket_suffix: "\${{ vars.BUCKET_SUFFIX }}", TF_VAR_alert_email: "\${{ vars.ALERT_EMAIL }}" }
    steps:
      - uses: actions/checkout@v5
      - uses: hashicorp/setup-terraform@v3
        with: { terraform_wrapper: false }
      - uses: aws-actions/configure-aws-credentials@v5
        with: { role-to-assume: "\${{ vars.APPLY_ROLE }}", aws-region: ap-northeast-2 }
      - run: terraform init -input=false
      - name: 방금 만든 바로 그 이미지로 (이름표가 아니라 내용의 지문으로 가리킨다)
        env: { DIGEST: "\${{ needs.image.outputs.digest }}" }
        run: terraform apply -input=false -auto-approve -var "image=$(terraform output -raw registry)@$DIGEST"
`;
const README = (c) => `# 작은 데이터 플랫폼 (AWS 서울)

원본을 쌓는 S3, PostgreSQL 한 대, 날마다 도는 작업, 비용 알림입니다.

**적용하면 돈이 듭니다.** 연습장의 “비용 셈하기”로 한 달 얼마인지 먼저 보세요. 연습이 끝나면 꼭 지우세요.

## 돈 들이지 않고 먼저 해 보기

AWS를 흉내 내는 서버를 내 컴퓨터에 띄우고 거기에 적용합니다. 진짜 계정은 쓰지 않습니다.

    docker compose -f practice/compose.yml run --rm terraform sh practice/try.sh

## 진짜 계정에 적용하기

1. 장부를 둘 버킷을 먼저 손으로 만듭니다. 버전 관리를 켜고, \`versions.tf\`의 CHANGE-ME를 그 이름으로 바꿉니다.
2. \`terraform init\`
3. \`terraform plan -var bucket_suffix=123456 -var alert_email=나@example.com\`
4. **\`must be replaced\`나 \`will be destroyed\`가 있는지 꼭 읽습니다.** DB나 버킷에 이 말이 있으면 멈추세요.
5. \`terraform apply\` (같은 -var를 붙입니다)

지우기: ${c.protect ? '`deletion_protection`과 `prevent_destroy`를 먼저 false로 바꿔 적용한 뒤 ' : ''}\`terraform destroy\`

## 되살리기 훈련

    sh drill/restore.sh

내 컴퓨터의 Docker 안에서 DB를 켜고, 일부러 지우고, 사고 바로 앞 시각으로 되살립니다. 1분이면 됩니다. 진짜 DB도 석 달에 한 번은 새 이름으로 되살려 보세요.

## GitHub에서 저절로 배포하기

\`.github/workflows/deploy.yml\`은 시험이 통과해야 계획을 보여 주고, main에 합쳐지면 사람의 승인을 받은 뒤 적용합니다.
AWS 열쇠를 저장소에 넣지 않습니다. IAM에 GitHub을 믿는 역할(OIDC)을 셋 만들고(읽기만, 이미지 올리기, 적용), 그 주소를 저장소 변수 PLAN_ROLE과 APPLY_ROLE에 넣으세요. 이미지를 올리는 역할은 PUSH_ROLE, 이미지 저장소 이름(\`${id(c.name)}-daily\`)은 IMAGE_REPO입니다. 첫 배포는 위의 5번까지 손으로 해 두어야 이미지를 올릴 곳이 있습니다. 역할은 이 저장소의 main 가지만 쓸 수 있게 좁히세요.
`;
const PRACTICE = { compose: `services:
  aws:
    image: motoserver/moto:latest
    environment: { MOTO_IAM_LOAD_MANAGED_POLICIES: "true" }
    networks: { default: { aliases: [123456789012.aws] } } # S3의 이름표는 계정 번호가 붙은 주소로 묻는다
  terraform:
    image: hashicorp/terraform:1.14
    depends_on: [aws]
    entrypoint: []
    working_dir: /work
    volumes: ["..:/src:ro"]
    environment: { AWS_ACCESS_KEY_ID: practice, AWS_SECRET_ACCESS_KEY: practice, AWS_ENDPOINT_URL: "http://aws:5000", AWS_S3_USE_PATH_STYLE: "true", TF_VAR_bucket_suffix: practice, TF_VAR_alert_email: me@example.com }
    command: ["sh", "/src/practice/try.sh"]
`, sh: `#!/bin/sh
# 흉내 서버에 적용해 본다. 진짜 AWS에는 닿지 않는다
set -e
mkdir -p /work && cd /work && cp /src/*.tf . && rm budget.tf # 비용 알림은 흉내 서버가 지원하지 않는다
cat > practice_override.tf <<'TF'
terraform {
  backend "local" {}
}
provider "aws" {
  region                      = "ap-northeast-2"
  s3_use_path_style           = true
  skip_credentials_validation = true
  default_tags { tags = {} } # 흉내 서버가 이름표를 돌려주지 않아서 뺀다
}
TF
terraform init -input=false > /dev/null
terraform apply -input=false -auto-approve > made.txt || { cat made.txt; exit 1; }
tail -8 made.txt
echo "--- 다시 계획하면 바뀔 것이 없어야 한다"
terraform plan -input=false -detailed-exitcode > again.txt && echo "바뀔 것 없음" || { grep -E "must be|will be" again.txt; exit 1; }
` };
export function toCloudFiles(input) {
  const c = { ...CLOUD, ...input };
  return [{ name: 'infra/versions.tf', text: VERSIONS(c) }, { name: 'infra/variables.tf', text: VARS(c) }, { name: 'infra/network.tf', text: NETWORK(c) }, { name: 'infra/lake.tf', text: LAKE(c) }, { name: 'infra/db.tf', text: DB(c) }, { name: 'infra/job.tf', text: JOB(c) }, { name: 'infra/registry.tf', text: REGISTRY }, { name: 'infra/budget.tf', text: BUDGET(c) }, { name: 'infra/outputs.tf', text: OUT }, { name: 'infra/practice/compose.yml', text: PRACTICE.compose }, { name: 'infra/practice/try.sh', text: PRACTICE.sh }, { name: 'app/daily.py', text: APP.main }, { name: 'app/test_daily.py', text: APP.test }, { name: 'app/requirements.txt', text: APP.req }, { name: 'app/requirements-dev.txt', text: APP.dev }, { name: 'app/Dockerfile', text: APP.docker }, { name: 'infra/drill/restore.sh', text: RESTORE_SH }, { name: '.github/workflows/deploy.yml', text: WORKFLOW }, { name: '.github/workflows/drift.yml', text: DRIFT }, { name: 'infra/README.md', text: README(c) }];
}
