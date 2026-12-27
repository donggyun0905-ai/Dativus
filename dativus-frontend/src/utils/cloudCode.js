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
  description = "날마다 돌릴 작업의 이미지. 배포할 때 태그가 아니라 다이제스트로 넘기는 편이 안전하다"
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
    name    = "daily"
    image   = var.image
    command = ["python", "-c", "print('hello')"] # 내 작업으로 바꾸세요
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
        with: { python-version: "3.12", cache: pip }
      - run: pip install -r requirements.txt
      - run: python -m pytest -q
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
      - run: terraform plan -input=false -lock=false -out=plan.bin
      - name: 지우거나 새로 만드는 것이 있으면 눈에 띄게
        run: |
          terraform show -json plan.bin | jq -r '.resource_changes[] | select(.change.actions | index("delete")) | "⚠️ " + .address + ": " + (.change.actions | join(" → "))' > gone.txt
          if [ -s gone.txt ]; then { echo "### 지워지는 것이 있어요"; cat gone.txt; } | tee -a "$GITHUB_STEP_SUMMARY"; else echo "지워지는 것 없음" >> "$GITHUB_STEP_SUMMARY"; fi

  apply:
    needs: test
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
      - run: terraform apply -input=false -auto-approve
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

## GitHub에서 저절로 배포하기

\`.github/workflows/deploy.yml\`은 시험이 통과해야 계획을 보여 주고, main에 합쳐지면 사람의 승인을 받은 뒤 적용합니다.
AWS 열쇠를 저장소에 넣지 않습니다. IAM에 GitHub을 믿는 역할(OIDC)을 둘 만들고(읽기만, 적용), 그 주소를 저장소 변수 PLAN_ROLE과 APPLY_ROLE에 넣으세요. 역할은 이 저장소의 main 가지만 쓸 수 있게 좁히세요.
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
  return [{ name: 'infra/versions.tf', text: VERSIONS(c) }, { name: 'infra/variables.tf', text: VARS(c) }, { name: 'infra/network.tf', text: NETWORK(c) }, { name: 'infra/lake.tf', text: LAKE(c) }, { name: 'infra/db.tf', text: DB(c) }, { name: 'infra/job.tf', text: JOB(c) }, { name: 'infra/budget.tf', text: BUDGET(c) }, { name: 'infra/outputs.tf', text: OUT }, { name: 'infra/practice/compose.yml', text: PRACTICE.compose }, { name: 'infra/practice/try.sh', text: PRACTICE.sh }, { name: '.github/workflows/deploy.yml', text: WORKFLOW }, { name: 'infra/README.md', text: README(c) }];
}
