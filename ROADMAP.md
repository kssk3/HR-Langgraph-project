# 채용 서류 심사 그래프 실습 로드맵 · 남은 단계

**이 문서에는 남은 손코딩 예시와 이미 확인한 실습의 근거를 모았습니다.** 어디까지 끝났는지와 전체 남은 작업 순서는 저장소 루트의 [PLAN_GOAL.md](PLAN_GOAL.md)에서 확인하세요.

- **작업 위치** · 원래 폴더 `hr-langgraph-mini-project`의 `main`에서 그대로 진행합니다. 원격 브랜치도 `main` 하나뿐입니다.
- **완료한 코드** · 1~6단계(`MemorySaver`)와 4A-⑥ 실습 코드는 끝나서 해설을 지웠습니다. 실제 코드는 아래 파일에 있습니다. 예전 상세 해설은 `git show archive/roadmap-full-20261212:backend/ROADMAP.md`로 다시 볼 수 있습니다.

| 완료 단계 | 다시 볼 파일 |
| --- | --- |
| 1. 상위 상태와 정상 경로 | [types.ts](backend/src/graph/types.ts) · [state.ts](backend/src/graph/state.ts) · [nodes.ts](backend/src/graph/nodes.ts) · [build.ts](backend/src/graph/build.ts) · [step1.test.ts](backend/test/graph/step1.test.ts) |
| 2. 서브그래프와 상태 연결 | [verification.ts](backend/src/graph/subgraphs/verification.ts) · [peer.ts](backend/src/graph/subgraphs/peer.ts) · [step2.test.ts](backend/test/graph/step2.test.ts) |
| 3. 이견과 재심의 | [retry.ts](backend/src/graph/retry.ts) · [step3.test.ts](backend/test/graph/step3.test.ts) |
| 4. 프롬프트와 출력 형식 | [backend/src/prompts/](backend/src/prompts/) · [step4.test.ts](backend/test/graph/step4.test.ts) |
| 4A. 버전 고정과 추적 코드 | [pins.ts](backend/src/prompts/pins.ts) · [langfuse.ts](backend/src/prompts/langfuse.ts) · [tracing.ts](backend/src/graph/tracing.ts) · [reviewers.live.ts](backend/src/prompts/reviewers.live.ts) · [step4a.test.ts](backend/test/graph/step4a.test.ts) |
| 4A-⑥. 실서비스 실습 코드 | [step4a-live.study.test.ts](backend/test/graph/step4a-live.study.test.ts) (실행 확인은 [아래](#step-4a-6)) |
| 5. 두 방식 비교 `c3b`·`c3a` | [step5.compare.test.ts](backend/test/graph/step5.compare.test.ts) (`buildIndependent`, `makeComparisonDeps`) |
| 6. 실행기와 재시작 복원 | [runner.ts](backend/src/graph/runner.ts) · [step6.test.ts](backend/test/graph/step6.test.ts) |

## 준비

```bash
cd backend
npm ci
npm test                 # 빌드 + 그래프 테스트 + 서버 테스트
npm run test:graph       # 그래프 테스트만
npx vitest run test/graph/step5.compare.test.ts   # 5단계 파일만
```

기본 테스트는 합성 입력만 씁니다. Langfuse·OpenAI 키는 [4A-⑥ 실행 확인](#step-4a-6)에서만 필요합니다.

<a id="step-5-cases" name="step-5-cases"></a>

## ▶ 5단계 확장 · 합성 사례 6종 비교

[프로젝트 계획의 합성 사례 6종](docs/PLAN.md#5-b안-비교-실험)을 다루는 모의 테스트 8개가 모두 통과했습니다. 5-1 파일 ID 전달 검사까지 통과했습니다. [사례 6종의 관찰 결과](docs/evaluation/synthetic-comparison.md)에 판정·이견·재심의·발행을 기록했습니다.

| | 사례 | 테스트 |
| --- | --- | --- |
| ✅ | **첫 심사에서 합의** | [비교 테스트](backend/test/graph/step5.compare.test.ts) 통과 |
| ✅ | 기술 평가와 처우의 충돌 (첫 평가 시점 기록) | [5-1 모의 테스트 통과](#step-5-1) |
| ✅ | 재확인 뒤 합의 | `c3a` |
| ✅ | 이력서와 포트폴리오 불일치 | [5-2 모의 테스트 통과](#step-5-2) |
| ✅ | 희망 금액 누락 또는 정책 조회 실패 | [5-3 모의 테스트 통과](#step-5-3) |
| ✅ | 재심의 2회 후에도 미합의 | `c3b` |

**연결 코드** · [Fastify의 결과 변환과 저장](#study-fastify-start).

**실행 결과를 정리할 때** · 판정의 근거, 남은 이견, 재확인·보류 조건, 면접 질문에 연결할 근거를 적습니다.

### 검증 완료 · 첫 심사에서 합의

실습을 완료했습니다. [실제 비교 테스트](backend/test/graph/step5.compare.test.ts)에서 두 경로의 검증문을 다시 볼 수 있습니다.

**확인 결과** · 두 경로 모두 `published`, 재심의 0회, 카드 1건, 면접 질문 3개입니다. 독립 평가의 교차 검토 기록은 0건이고, 협업 평가는 한 라운드의 검토 기록 2건을 남깁니다. [협업 그래프](backend/src/graph/build.ts)

- **준비** · 기본 `makeFakeDeps()`는 처우가 밴드 안이고 두 초기 초안이 모두 `pass`입니다. 두 번 호출하면 각 경로가 발행한 모의 카드를 자기 목록에 기록합니다. [기본 모의 응답](backend/test/graph/fixtures.ts)
- **실행** · 같은 `input`으로 독립 평가와 협업 평가를 한 번씩 실행합니다. 독립 평가는 초안에서 합의로 넘어갑니다. 협업 평가는 기술·HR이 서로 검토한 뒤 합의합니다.
- **결과 읽기** · 협업 경로의 교차 검토 한 라운드에서 기술·HR 기록이 각 1건 저장되어 `peerRounds`에 2건이 들어갑니다. 두 경로 모두 첫 합의에서 발행하므로 `reconciliationAttempts`는 0입니다.

**재실행** · `backend/`에서 `npx vitest run test/graph/step5.compare.test.ts`로 같은 검증을 다시 실행할 수 있습니다.

자동 정리는 현재 체크아웃의 루트 `ROADMAP.md`에 적용합니다. 등록을 끄려면 `backend/.hr-roadmap-autoupdate.local.md`를 제거하세요. 이 파일은 Git에서 제외됩니다.

<a id="step-6-server" name="step-6-server"></a>

## 6단계 이후 · PostgreSQL 실행기를 Fastify에 연결

[PostgreSQL 실행기](#study-postgres)와 [그래프 어댑터](backend/src/adapters/graph-screening.ts)는 로컬 작업본에 있습니다. Fastify 진입점은 합성 의존성으로 실제 그래프를 실행합니다. [그래프 결과 변환과 연결](#study-fastify)을 확인할 수 있습니다.

<a id="step-4a-6" name="step-4a-6"></a>

## 4A-⑥ · 실서비스 실행 확인 (코드 완료, 실행만 남음)

서버 쪽 합성 실행 추적(`HR_LANGFUSE_TRACING=1`)은 Cloud 수신까지 확인됐습니다. 남은 것은 그래프 실습 테스트를 실제 Langfuse·OpenAI로 한 번 돌려 보는 일입니다. 모듈별 추가 구현은 [남은 구현과 개선 예시](#remaining-implementation-examples)에서 이어갑니다.

1. 합성 사례 전용 Langfuse 프로젝트에 텍스트 프롬프트 `screen-tech`, `screen-hr`를 `production` 레이블로 만듭니다. [기술 문장](backend/src/prompts/tech.ts)·[HR 문장](backend/src/prompts/hr.ts)의 `${factsJson}`은 `{{facts}}`, `${bandJson}`은 `{{band}}`로 바꿉니다.
2. 저장소 루트 `.env`(커밋되지 않음)에 `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`, `LANGFUSE_BASE_URL`, `OPENAI_API_KEY`를 넣습니다. 테스트는 `.env`를 자동으로 읽지 않으므로 아래처럼 먼저 불러옵니다. 다른 `OTEL_*` 설정은 없어야 합니다.
3. `backend/`에서 실행합니다.

```bash
set -a; source ../.env; set +a
STUDY_OPENAI_MODEL=<모델 이름> RUN_LANGFUSE_STUDY=1 npx vitest run test/graph/step4a-live.study.test.ts
```

4. 출력된 `runId`로 Langfuse **Tracing**에서 단계, 역할별 프롬프트 버전, 시간, 결과 코드를 확인합니다. 토큰 수는 현재 기록하지 않습니다.
5. 레이블이 가리키는 버전을 옮긴 뒤 새 실행에서 버전이 바뀌는지, 같은 실행의 재심의에서는 초기 버전이 유지되는지 확인합니다.

<a id="remaining-implementation-examples" name="remaining-implementation-examples"></a>

## 구현 결과와 다음 검증 · 파일별 시작점

기준은 사용자가 여는 로컬 `main`(`644871e`)과 저장된 작업본입니다.

| 작업 | 결과와 시작점 |
| --- | --- |
| 5단계 비교 기록 | [합성 사례 6종과 두 가지 5-3 변형](docs/evaluation/synthetic-comparison.md) |
| 실행권과 재시작 복구 | [저장소와 워커](#study-postgres) |
| Fastify 결과 변환 | [완료·보류를 반환하는 실제 코드](#study-fastify-start) |
| 서버 로그와 추적 | [요청 ID와 추적 ID 확인](#study-server-logs) |
| Drive·MCP·Notion | [로컬 처우 MCP 실행과 실제 도구 검증 범위](#study-external) |
| 프런트엔드 | [같은 스레드의 조회 정책](#study-frontend) |

### 1. 비교 실습 · 모의 결과와 남은 확인

<a id="step-5-results" name="step-5-results"></a>

**검증 기록** · 2026-12-13 로컬 `main`(`644871e`)의 저장된 작업본에서 아래 명령으로 비교 테스트 **8/8 통과**를 확인했습니다. 12월 12일 5-1·5-2 선택 검사 2/2 통과와 별개의 실행입니다.

```bash
cd backend
CI=1 ./node_modules/.bin/vitest run test/graph/step5.compare.test.ts --reporter=default
```

<a id="step-5-1" name="step-5-1"></a>

#### 5-1. 기술 평가 통과와 처우 밴드 초과 · 모의 검증 완료

[비교 테스트](backend/test/graph/step5.compare.test.ts)의 ‘첫 평가: 기술 통과와 밴드 초과를 함께 남긴다’를 읽습니다. 기술 `pass`와 처우 `above_band`는 서로 다른 판단입니다. 독립 경로는 `compensation_exception`을 미해결 이견으로 남기고, 협업 경로의 첫 `recheck`는 이 이견과 정책 버전 `v1`을 받습니다. 두 경로에서 첫 기술·HR 초안 호출 인자도 비교합니다.

**검증 완료** · 저장된 5-1은 `driveFileId`를 사용하고 독립·협업 경로의 `extractFacts`가 각각 그 ID로 한 번씩 호출됐는지 검사합니다. 2026-12-13 원본 비교 테스트 8개가 모두 통과했습니다. [사례별 판정·이견·재심의·발행 결과](docs/evaluation/synthetic-comparison.md)를 확인할 수 있습니다.

<a id="step-5-2" name="step-5-2"></a>

#### 5-2. 이력서와 포트폴리오 불일치 · 모의 검증 완료

[비교 테스트](backend/test/graph/step5.compare.test.ts)의 ‘서류 불일치: 두 출처를 남기고 확인할 때까지 보류한다’를 읽습니다. 두 경로 모두 이력서의 ‘3개월’과 포트폴리오의 ‘9개월’을 출처로 남기고, 같은 사실 ID를 가리키는 `project_period_mismatch`를 미해결 상태로 기록합니다. 발행된 모의 카드가 0건인지도 검사합니다. 저장된 검증문은 발행 차단까지 확인하며, `status`와 `finalDecision` 값은 별도로 단언하지 않습니다.

<a id="step-5-3" name="step-5-3"></a>

#### 5-3. 희망 금액 누락과 정책 조회 실패 · 모의 검증 완료

[비교 테스트](backend/test/graph/step5.compare.test.ts) 끝의 `it.each` 두 건을 읽습니다. 금액 누락은 `undefined`, 정책 조회 실패는 `55_000_000`을 처우 조회에 전달합니다. 두 경로 모두 `unknown`과 각 실패 사유를 결과 및 `f-band` 출처에 남깁니다. 실제 MCP의 응답을 확인하는 단계는 [외부 도구](#study-external)입니다.

<a id="study-postgres" name="study-postgres"></a>

### 2. PostgreSQL · 한 작업자만 실행하고 같은 스레드 재개

[워커](backend/src/server/screening-worker.ts)는 처리할 행을 잠그고 결과를 같은 트랜잭션에 저장합니다. 다른 워커는 잠긴 행을 건너뜁니다. 작업자가 종료되면 PostgreSQL이 잠금을 풀고, 다음 워커는 [실행기](backend/src/persistence/screening-runner.ts)가 읽은 가장 최근 체크포인트에 맞춰 실행합니다. 두 워커의 같은 작업 진입 차단, 발행 직전 작업자 종료, PostgreSQL 재시작 후 같은 스레드 재개를 [서버 통합 테스트](backend/test/server/tracing.test.mjs)에서 확인했습니다.

<a id="study-fastify" name="study-fastify"></a>

### 3. Fastify · 그래프 결과를 HTTP 계약으로 바꾸기

<a id="study-fastify-start" name="study-fastify-start"></a>

[그래프 결과 변환](backend/src/server/graph-result.ts)의 `mapResult`가 [완료 계약](backend/src/server/contracts.ts)과 [보류 계약](backend/src/server/approval-contracts.ts)을 검사합니다. 완료면 실제 근거가 연결된 질문 세 개를 반환하고, 보류면 저장된 근거를 가리키는 관리자 확인 요청을 만듭니다. [첫 합의 테스트](backend/test/graph/step5.compare.test.ts)는 각 질문의 근거 ID를 실제 자료와 대조합니다.

[교차 검토](backend/src/graph/subgraphs/peer.ts)는 그때의 판정을 보존합니다. 서버는 같은 라운드의 기술·HR 기록을 한 쌍으로 묶습니다. 아직 이견이 없었던 첫 라운드의 `conflictId`는 `null`입니다. 서로 다른 문서 출처는 `sources`에 함께 남깁니다.

[Fastify 진입점](backend/src/server/main.ts)은 접수만 저장하고 202를 반환합니다. 작업자는 실제 그래프를 실행하고 같은 `thread_id`로 조회할 결과를 저장합니다. 합성 보류를 확인하려면 시험 요청의 `role`을 `synthetic_hold`로 지정하세요. [서버 실행 설정](backend/SERVER_PLAN.md)

<a id="study-server-logs" name="study-server-logs"></a>

### 4. 서버 로그 · 요청 ID와 추적 ID

[워커](backend/src/server/screening-worker.ts)는 접수의 요청 ID를 이어받아 [실행·저장 로그](backend/src/server/run-and-save.ts)에 남깁니다. 로컬 수집기로 보내는 추적의 `traceId`가 저장 성공 로그와 같은지 확인했습니다. 이번 검증 범위는 루프백 수집기이며, Cloud 조회는 시험용 프로젝트에서 별도로 확인합니다. [추적 테스트](backend/test/server/tracing.test.mjs)

<a id="study-external" name="study-external"></a>

### 5. 외부 도구 · 처우 MCP는 로컬 확인, Drive·Notion은 시험 환경 필요

- [환경값 예시](backend/.env.example)의 `HR_COMPENSATION_MCP_URL=http://127.0.0.1:3100/mcp`를 지정하면 [처우 어댑터](backend/src/adapters/compensation-mcp.ts)가 로컬 MCP를 호출합니다. `backend`를 `backend_developer`로 변환하고 합성 실습의 직급은 `mid`로 고정합니다. 시험 금액 5,500만 원이 정책 v1 밴드에 들어가는 것을 확인했습니다.
- Google Drive는 OAuth와 합성 서류의 파일 ID, Notion은 시험용 데이터 소스와 관리자 승인 검증 설정을 정한 뒤 실행합니다. [Notion 어댑터](backend/src/adapters/notion-cards.ts)와 [응답 유실 서버 테스트](backend/test/server/screening.test.mjs)는 합성 카드 재조회에 사용합니다.
- 실제 모델과 Langfuse Cloud용 프롬프트는 [4A-⑥ 실습](#step-4a-6)에서 확인합니다.

<a id="study-frontend" name="study-frontend"></a>

### 6. 프런트엔드 · 실제 API 합성 응답의 조회 정책

[프런트 파서](frontend/src/lib/api.ts)가 실제 Fastify가 반환한 완료와 보류를 읽었습니다. [조회 정책](frontend/src/lib/screening.ts)은 모의 발행 요청이 없는 완료에서 조회를 멈추고, 관리자 보류 상태에서 이어갑니다. Notion 발행 확인 대기→완료는 [프런트 모의 검사](frontend/test/screening.test.ts) 범위입니다.

## 담당 범위

| 담당 | 파일과 작업 범위 |
| --- | --- |
| kssk3 | `backend/src/graph/`, `backend/src/prompts/`, `backend/test/graph/` · 그래프, 프롬프트, 실행기의 버전 조회·추적 연결 |
| 서버 담당 | `backend/src/server/`, `backend/src/persistence/`, `backend/src/adapters/`, `backend/test/server/` · HTTP, 저장소, 연동 어댑터, 모의 실행기, 서버 로그 |

의존 방향은 `backend/src/prompts` → `backend/src/graph` 한쪽만 둡니다. `backend/src/graph`가 `backend/src/prompts`를 가져오면 아키텍처 게이트가 `coupling/cycle`로 막습니다.

## 막혔을 때

테스트 입력과 관찰한 상태 키를 먼저 적습니다. 마지막으로 예상과 일치한 노드와 바로 다음 노드를 찾으면 어떤 함수의 결과가 달랐는지 좁힐 수 있습니다.
