# 채용 서류 심사 그래프 실습 로드맵 · 남은 단계

**이 문서에는 아직 끝나지 않은 손코딩만 남겼습니다.** 어디까지 끝났는지와 전체 남은 작업 순서는 저장소 루트의 [PLAN_GOAL.md](../PLAN_GOAL.md)에서 확인하세요.

- **작업 위치** · 원래 폴더 `hr-langgraph-mini-project`의 `main`에서 그대로 진행합니다. 원격 브랜치도 `main` 하나뿐입니다.
- **완료한 코드** · 1~6단계(`MemorySaver`)와 4A-⑥ 실습 코드는 끝나서 해설을 지웠습니다. 실제 코드는 아래 파일에 있습니다. 예전 상세 해설은 `git show archive/roadmap-full-20261212:backend/ROADMAP.md`로 다시 볼 수 있습니다.

| 완료 단계 | 다시 볼 파일 |
| --- | --- |
| 1. 상위 상태와 정상 경로 | [types.ts](src/graph/types.ts) · [state.ts](src/graph/state.ts) · [nodes.ts](src/graph/nodes.ts) · [build.ts](src/graph/build.ts) · [step1.test.ts](test/graph/step1.test.ts) |
| 2. 서브그래프와 상태 연결 | [verification.ts](src/graph/subgraphs/verification.ts) · [peer.ts](src/graph/subgraphs/peer.ts) · [step2.test.ts](test/graph/step2.test.ts) |
| 3. 이견과 재심의 | [retry.ts](src/graph/retry.ts) · [step3.test.ts](test/graph/step3.test.ts) |
| 4. 프롬프트와 출력 형식 | [src/prompts/](src/prompts/) · [step4.test.ts](test/graph/step4.test.ts) |
| 4A. 버전 고정과 추적 코드 | [pins.ts](src/prompts/pins.ts) · [langfuse.ts](src/prompts/langfuse.ts) · [tracing.ts](src/graph/tracing.ts) · [reviewers.live.ts](src/prompts/reviewers.live.ts) · [step4a.test.ts](test/graph/step4a.test.ts) |
| 4A-⑥. 실서비스 실습 코드 | [step4a-live.study.test.ts](test/graph/step4a-live.study.test.ts) (실행 확인은 [아래](#step-4a-6)) |
| 5. 두 방식 비교 `c3b`·`c3a` | [step5.compare.test.ts](test/graph/step5.compare.test.ts) (`buildIndependent`, `makeComparisonDeps`) |
| 6. 실행기와 재시작 복원 | [runner.ts](src/graph/runner.ts) · [step6.test.ts](test/graph/step6.test.ts) |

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

## ▶ 5단계 확장 · 합성 사례 6개 비교 (지금 손코딩할 곳)

[프로젝트 계획의 합성 사례 6개](../docs/PLAN.md#5-b안-비교-실험) 중 2개가 끝났습니다.

| | 사례 | 테스트 |
| --- | --- | --- |
| ⬜ | **첫 심사에서 합의** ← 다음 | 새로 작성 |
| ⬜ | 기술 평가와 처우의 충돌 (첫 평가 시점 기록) | 새로 작성 |
| ✅ | 재확인 뒤 합의 | `c3a` |
| ⬜ | 이력서와 포트폴리오 불일치 | 새로 작성 |
| ⬜ | 희망 금액 누락 또는 정책 조회 실패 | 새로 작성 |
| ✅ | 재심의 2회 후에도 미합의 | `c3b` |

**사례마다 먼저 적을 것** · 근거가 있는 판정, 놓치면 안 되는 이견, 재확인·보류가 필요한 조건, 면접 질문에 연결할 근거.

### 다음 테스트 · 첫 심사에서 합의

`step5.compare.test.ts` 맨 아래에 테스트 한 건을 추가합니다.

1. **의존성** · `makeComparisonDeps()`는 처우를 항상 `above_band`로 만드므로 이 사례에는 맞지 않습니다. 기본 `makeFakeDeps()`(밴드 안, 두 초안 모두 `pass`)를 경로마다 **따로** 호출합니다. [기본 모의 응답](test/graph/fixtures.ts) · [정상 경로 예시](test/graph/step1.test.ts)
2. **실행** · 같은 입력으로 `buildIndependent(...)`와 `buildGraph(...).compile()`을 각각 실행합니다.
3. **확인** · 두 경로 모두 재심의 0회, `status: "published"`, 모의 카드 1건, 면접 질문 3개.

**실행 전 예측** · 두 경로 모두 재심의가 0회라면, 협업 경로의 `peerRounds`도 비어 있을까요? 테스트 뒤 `peerRounds.length`와 `reconciliationAttempts`를 나란히 보면 교차 검토와 재심의가 어디서 갈리는지 보입니다.

**완료 기준** · `npx vitest run test/graph/step5.compare.test.ts` 통과. 결과를 비교표의 첫 행으로 남깁니다. 나머지 사례도 같은 구조로 채웁니다.

<a id="step-6-server" name="step-6-server"></a>

## 6단계 이후 · `PostgresSaver`와 Fastify 연결 (Earth와 함께)

`MemorySaver` 재개는 끝났습니다(`step6.test.ts`). 남은 것은 프로세스를 재시작해도 이어지는 저장소와 서버 연결입니다.

- **저장소** · [서버 계획](SERVER_PLAN.md)에 맞춰 `PostgresSaver`를 연결합니다. 현재 [잠금 파일](package-lock.json)에는 해당 패키지가 없습니다. **카드 생성 후 응답 유실**도 시험해서 같은 키의 기존 카드 조회가 먼저 일어나는지 확인합니다.
- **서버 연결** · [`buildApp`](src/server/app.ts)은 `runScreening`을 주입받으며 기본값은 [모의 실행기](src/adapters/fake-screening.ts)입니다. 주입 함수는 `threadId`, `driveFileId`, `role`을 받으므로 그래프의 `caseId`를 어디서 가져올지 정합니다.

| 확인 항목 | 현재 그래프 | 현재 서버 계약 |
| --- | --- | --- |
| 최종 판정과 질문 | `finalDecision.verdict`, 문자열 질문 배열 | [완료 계약](src/server/contracts.ts)의 `finalDecision.code`, `version`, `evidenceIds`, 근거가 붙은 질문 객체 3개 |
| 보류 | `status: "needs_review"`와 미해결 이견 | [보류 계약](src/server/approval-contracts.ts)의 `state`와 `adminReviewRequest` |
| 발행 | 발행 노드가 `notionUrl`을 받은 뒤 `status: "published"` | 응답의 판정 상태와 `publication.status`가 구분됨 |

**완료 기준** · `POST /v1/candidate/screen`의 `thread_id`로 `GET /v1/candidate/{thread_id}/dossier`를 조회하고, 프로세스를 실제로 재시작해도 같은 스레드가 이어지며 라운드 기록이 한 건만 남습니다. [잠정 실행기 계약](../docs/contracts/graph-runner.v1.json) · [공통 계약 초안](../docs/scope-hr-langgraph.md)

<a id="step-4a-6" name="step-4a-6"></a>

## 4A-⑥ · 실서비스 실행 확인 (코드 완료, 실행만 남음)

서버 쪽 합성 실행 추적(`HR_LANGFUSE_TRACING=1`)은 Cloud 수신까지 확인됐습니다. 남은 것은 그래프 실습 테스트를 실제 Langfuse·OpenAI로 한 번 돌려 보는 일입니다.

1. 합성 사례 전용 Langfuse 프로젝트에 텍스트 프롬프트 `screen-tech`, `screen-hr`를 `production` 레이블로 만듭니다. [기술 문장](src/prompts/tech.ts)·[HR 문장](src/prompts/hr.ts)의 `${factsJson}`은 `{{facts}}`, `${bandJson}`은 `{{band}}`로 바꿉니다.
2. 저장소 루트 `.env`(커밋되지 않음)에 `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`, `LANGFUSE_BASE_URL`, `OPENAI_API_KEY`를 넣습니다. 테스트는 `.env`를 자동으로 읽지 않으므로 아래처럼 먼저 불러옵니다. 다른 `OTEL_*` 설정은 없어야 합니다.
3. `backend/`에서 실행합니다.

```bash
set -a; source ../.env; set +a
STUDY_OPENAI_MODEL=<모델 이름> RUN_LANGFUSE_STUDY=1 npx vitest run test/graph/step4a-live.study.test.ts
```

4. 출력된 `runId`로 Langfuse **Tracing**에서 단계, 역할별 프롬프트 버전, 시간, 결과 코드를 확인합니다. 토큰 수는 현재 기록하지 않습니다.
5. 레이블이 가리키는 버전을 옮긴 뒤 새 실행에서 버전이 바뀌는지, 같은 실행의 재심의에서는 초기 버전이 유지되는지 확인합니다.

## 담당 범위

| 담당 | 파일과 작업 범위 |
| --- | --- |
| kssk3 | `backend/src/graph/`, `backend/src/prompts/`, `backend/test/graph/` · 그래프, 프롬프트, 실행기의 버전 조회·추적 연결 |
| 서버 담당 | `backend/src/server/`, `backend/src/persistence/`, `backend/src/adapters/`, `backend/test/server/` · HTTP, 저장소, 연동 어댑터, 모의 실행기, 서버 로그 |

의존 방향은 `src/prompts` → `src/graph` 한쪽만 둡니다. `src/graph`가 `src/prompts`를 가져오면 아키텍처 게이트가 `coupling/cycle`로 막습니다.

## 막혔을 때

테스트 입력과 관찰한 상태 키를 먼저 적습니다. 마지막으로 예상과 일치한 노드와 바로 다음 노드를 찾으면 어떤 함수의 결과가 달랐는지 좁힐 수 있습니다.
