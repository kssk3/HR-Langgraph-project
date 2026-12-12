# 채용 서류 심사 그래프 실습 로드맵 · 남은 단계

**이 문서에는 아직 끝나지 않은 손코딩만 남겼습니다.** 어디까지 끝났는지와 전체 남은 작업 순서는 저장소 루트의 [PLAN_GOAL.md](../PLAN_GOAL.md)에서 확인하세요.

- **작업 위치** · 원래 폴더 `hr-langgraph-mini-project`의 `main`에서 그대로 진행합니다. 별도 실습 브랜치나 작업 폴더는 쓰지 않습니다.
- **완료한 1~4A단계 코드** · 이 문서에서 해설 코드를 지웠습니다. 실제 코드는 아래 파일에 있고, 지운 상세 해설(2,866줄)은 `git show 712b5c0:backend/ROADMAP.md`로 다시 볼 수 있습니다.

| 완료 단계 | 다시 볼 파일 |
| --- | --- |
| 1. 상위 상태와 정상 경로 | [types.ts](src/graph/types.ts) · [state.ts](src/graph/state.ts) · [nodes.ts](src/graph/nodes.ts) · [build.ts](src/graph/build.ts) · [step1.test.ts](test/graph/step1.test.ts) |
| 2. 서브그래프와 상태 연결 | [verification.ts](src/graph/subgraphs/verification.ts) · [peer.ts](src/graph/subgraphs/peer.ts) · [step2.test.ts](test/graph/step2.test.ts) |
| 3. 이견과 재심의 | [retry.ts](src/graph/retry.ts) · [step3.test.ts](test/graph/step3.test.ts) |
| 4. 프롬프트와 출력 형식 | [src/prompts/](src/prompts/) · [step4.test.ts](test/graph/step4.test.ts) |
| 4A. 버전 고정과 추적 코드 | [pins.ts](src/prompts/pins.ts) · [langfuse.ts](src/prompts/langfuse.ts) · [tracing.ts](src/graph/tracing.ts) · [reviewers.live.ts](src/prompts/reviewers.live.ts) · [step4a.test.ts](test/graph/step4a.test.ts) |
| 5. 기준 사례 `c3b` 협업 경로 | [step5.compare.test.ts 34~52행](test/graph/step5.compare.test.ts) |

## 준비

```bash
cd backend
npm ci
npm test                 # 빌드 + 그래프 테스트 + 서버 테스트
npm run test:graph       # 그래프 테스트만
npx vitest run test/graph/step5.compare.test.ts   # 5단계 파일만
```

기본 테스트는 합성 입력만 씁니다. Langfuse·OpenAI 키는 [4A-⑥ 서비스 실습](#step-4a-6)에서만 필요합니다.

<a id="step-5" name="step-5"></a>

## ▶ 5단계 · 두 방식 비교 (지금 손코딩할 곳)

**바로 할 일** · [test/graph/step5.compare.test.ts](test/graph/step5.compare.test.ts)의 첫 테스트 끝 `});` 아래에 두 번째 테스트를 작성합니다. 첫 테스트(협업 경로: 재심의 2회 → `needs_review`, 카드 0건, 미해결 이견 1건)는 그대로 둡니다.

```ts
it("c3b 독립 평가에서는 기술·HR이 한 번씩 평가하고 재심의 없이 보류한다", async () => {
    // 같은 입력으로 기술·HR 초안을 얻고 합의 판단을 한 번 실행한다.
    // 실제 호출 횟수와 보류 결과를 확인한다.
});
```

1. **재사용** · 파일 상단의 `above`, `reviewer`, `makeFakeDeps`를 그대로 씁니다. 실행마다 `makeFakeDeps`를 새로 호출해 발행 배열과 호출 기록을 초기화합니다. [기본 모의 응답](test/graph/fixtures.ts)
2. **비교 조건 고정** · 합성 입력, 추출 근거, 처우 응답(`above_band`), 초안 함수, 고정 프롬프트 버전을 두 실행에서 공유합니다.
3. **독립 평가 종료 조건 작성** · 첫 초안 두 개를 기존 `consensus`에 한 번 넘깁니다. 합의하면 모의 발행, 실패하면 `hold`로 끝냅니다. 재심의로 돌아가는 간선은 만들지 않습니다. [합의 판단과 보류](src/graph/nodes.ts)
4. **주의** · `buildGraph(deps, { crossReview: false })`는 상대 의견 교환만 건너뜁니다. 합의 실패 시 상위 그래프가 여전히 재심의로 돌아가므로 독립 평가가 아닙니다. [교차 검토 분기](src/graph/subgraphs/peer.ts) · [합의 뒤 분기](src/graph/nodes.ts#L125-L130)
5. **기록해서 확인** · `draftReview`가 반환한 라운드 0 초안을 심사자별로 기록해 두 실행에서 일치하는지 봅니다. `recheck`는 호출 횟수만 세고 빈 배열을 반환합니다. 상태, 최종 판정, 미해결 이견, `peerRounds`, 재심의 횟수, 모의 발행 수를 나란히 확인합니다.

<a id="compare-practice"></a>

**예상값** (초안 수는 기술·HR 합산, 첫 평가는 라운드 0, 재심의 2회는 라운드 1·2)

| 확인 항목 | 독립 평가 1회 | 교차 검토만 끈 기존 그래프 | 교차 검토·재심의 (완료된 첫 테스트) |
| --- | --- | --- | --- |
| 초안 호출 | 2회 | 6회 | 6회 |
| `peerRounds.length` | 0 | 0 | 6 |
| 재심의 횟수 / `recheck` 호출 | 0 / 0 | 2 / 2 | 2 / 2 |
| 종료 상태 / 모의 발행 | `needs_review` / 0건 | `needs_review` / 0건 | `needs_review` / 0건 |
| 최종 판정 / 미해결 이견 | `finalDecision: null` / `compensation_exception` 1건 | 동일 | 동일 |

**완료 기준** · 위 표의 독립 평가 열이 테스트로 통과합니다. `c3b`는 예외 근거가 끝까지 없어 종료 상태가 같을 수 있으니, 숫자와 함께 어떤 이견이 왜 열린 채로 남았는지 한 줄로 적습니다.

### 5단계 다음 · 합성 사례 6개로 확장

첫 비교가 통과하면 같은 방법을 [프로젝트 계획의 합성 사례 6개](../docs/PLAN.md)에 적용합니다. 판정이 바뀌는 사례는 별도 사례에서만 새 예외 근거를 반환하고, 처음 등장한 라운드와 의견을 바꾼 근거를 기록합니다. 사례별로 **근거가 있는 판정 수, 놓친 이견 수, 해결 근거 없이 닫힌 이견 수, 올바른 재심의·보류 건수, 질문별 근거 연결**을 적습니다.

<a id="step-6" name="step-6"></a>

## 6단계 · 그래프 실행기와 재시작 복원 (5단계 다음)

**직접 작성할 파일** · `src/graph/runner.ts`, `test/graph/step6.test.ts`

**예측 질문** · 판정이 나온 뒤 발행에서 실패하면, 같은 `thread_id`로 이어갈 때 어디서 다시 시작해야 할까요?

### 그래프 실행기 실습

1. 체크포인트 저장소를 받아 [`buildGraph(deps).compile({ checkpointer })`](src/graph/build.ts#L68-L99)로 컴파일하는 실행기를 작성합니다. 서버 요청 ID를 `{ configurable: { thread_id: threadId } }`에 연결하고, 새 입력으로 시작·`getState(config)`로 조회·`invoke(null, config)`로 재개를 구분합니다.
2. 한 프로세스 안의 같은 `MemorySaver`로 시작합니다. 모의 발행기가 카드를 만들기 전에 한 번 실패하게 하고 `getState(config)`의 `next`, `status`, `finalDecision`, `notionUrl`을 읽습니다. 발행만 남은 상태에서 재개하면 다시 추출하지 않고 같은 발행 키로 한 건만 끝나는지, 새 `thread_id`에는 체크포인트가 없는지 테스트합니다.
3. 그다음 지속형 저장소로 프로세스 재시작을 확인합니다. 현재 [잠금 파일](package-lock.json)에 `@langchain/langgraph-checkpoint-postgres`가 없으므로 [서버 계획](SERVER_PLAN.md)에 맞춰 테스트 DB와 `PostgresSaver` 초기화를 서버 담당과 정합니다. 카드 생성 후 응답 유실은 생성 전 실패와 따로 시험합니다.

### Fastify 연결 실습

[서버 진입점](src/server/main.ts)은 합성 접수·조회용입니다. [`buildApp`](src/server/app.ts)은 `runScreening`을 주입받으며 기본값은 [모의 실행기](src/adapters/fake-screening.ts)입니다. 주입 함수는 `threadId`, `driveFileId`, `role`을 받으므로 그래프의 `caseId`를 어디서 가져올지 정합니다.

| 확인 항목 | 현재 그래프 | 현재 서버 계약 |
| --- | --- | --- |
| 최종 판정과 질문 | `finalDecision.verdict`, 문자열 질문 배열 | [완료 계약](src/server/contracts.ts)의 `finalDecision.code`, `version`, `evidenceIds`, 근거가 붙은 질문 객체 3개 |
| 보류 | `status: "needs_review"`와 미해결 이견 | [보류 계약](src/server/approval-contracts.ts)의 `state`와 `adminReviewRequest` |
| 발행 | 발행 노드가 `notionUrl`을 받은 뒤 `status: "published"` | 응답의 판정 상태와 `publication.status`가 구분됨 |

[잠정 실행기 계약 예시](../docs/contracts/graph-runner.v1.json)와 서버 스키마를 함께 보며 값 변환과 발행 책임을 정합니다. 연결 뒤 `POST /v1/candidate/screen`의 `thread_id`로 `GET /v1/candidate/{thread_id}/dossier`를 조회하고, 테스트 프로세스를 실제로 재시작해도 같은 스레드가 이어지며 라운드 기록이 한 건만 남는지 확인합니다.

**실행기 인계** · 서버 담당에게 그래프 진입점, 테스트 입력과 결과 상태 예시, `thread_id`로 진행 상황을 조회하는 방법을 넘깁니다. 진행 중·합의·보류·실패의 뜻과, 판정 저장과 발행 확인이 구분된다는 점을 적습니다. HTTP 이름과 오류 응답은 [공통 계약 초안](../docs/scope-hr-langgraph.md)에 맞춥니다.

<a id="step-4a-6" name="step-4a-6"></a>

## 4A-⑥ · Langfuse 테스트 프로젝트 연결 (6단계 실행기와 함께)

코드는 끝났고 실제 서비스 확인만 남았습니다. 현재 검증 범위는 모의 Langfuse 클라이언트·모델, 실제 SDK 관찰 내용, 로컬 HTTP 전송까지입니다.

1. 합성 사례 전용 Langfuse 테스트 프로젝트에 텍스트 프롬프트 `screen-tech`와 `screen-hr`를 만듭니다. [기술 문장](src/prompts/tech.ts)과 [HR 문장](src/prompts/hr.ts)을 옮기면서 `${factsJson}`은 `{{facts}}`로, `${bandJson}`은 `{{band}}`로 바꿉니다. `langfusePromptSource()`의 기본 레이블은 `production`입니다.
2. 실습 프로세스에 `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`, `LANGFUSE_BASE_URL`, `OPENAI_API_KEY`를 공급합니다. 다른 `OTEL_*` 설정은 없어야 합니다. 모델 이름은 `makeLiveDraftReview()`의 인자로 고릅니다.
3. 6단계 실행기에서 프롬프트 소스의 `pin()`을 `Deps.pinPrompts`에, `makeLiveDraftReview(source, model)`을 `Deps.draftReview`에 연결합니다. `NodeObserver`에서 고정 버전과 가명 실행 ID를 쓰고 `recordStep()`에는 허용한 결과 코드와 토큰 수만 넘깁니다. `startTracing()`과 `finishTracing()`을 한 쌍으로 관리합니다.
4. 레이블을 옮긴 뒤 같은 실행(재심의는 최초 버전)과 새 실행(변경 버전)을 비교합니다. 가명 실행 ID로 단계·버전·코드·시간을 찾고, 합성 이력서와 연락처 문자열이 추적에서 빠졌는지 확인합니다.

## 담당 범위

| 담당 | 파일과 작업 범위 |
| --- | --- |
| kssk3 | `backend/src/graph/`, `backend/src/prompts/`, `backend/test/graph/` · 그래프, 프롬프트, 실행기의 버전 조회·추적 연결 |
| 서버 담당 | `backend/src/server/`, `backend/src/persistence/`, `backend/src/adapters/`, `backend/test/server/` · HTTP, 저장소, 연동 어댑터, 모의 실행기 |

의존 방향은 `src/prompts` → `src/graph` 한쪽만 둡니다. `src/graph`가 `src/prompts`를 가져오면 아키텍처 게이트가 `coupling/cycle`로 막습니다.

## 막혔을 때

테스트 입력과 관찰한 상태 키를 먼저 적습니다. 마지막으로 예상과 일치한 노드와 바로 다음 노드를 찾으면 어떤 함수의 결과가 달랐는지 좁힐 수 있습니다.
