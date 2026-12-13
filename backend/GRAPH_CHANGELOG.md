# 그래프 변경 기록

`backend/src/graph/`, `backend/src/prompts/`, `backend/test/graph/`에서 바뀐 내용과 그 이유를 날짜순으로 적는다. 단계별 목표와 완료 기준은 [로드맵](../ROADMAP.md)에 있다.

## 2026-12-13 · 그래프 결과를 API에 연결

- [교차 검토](src/graph/subgraphs/peer.ts)의 역할별 기록에 해당 라운드의 판정과 진입 시 확인할 이견 ID를 저장한다. 마지막 판정을 모든 과거 라운드에 복사하면 재심의 전후 의견 변화가 사라지기 때문이다.
- [첫 합의 테스트](test/graph/step5.compare.test.ts)는 질문 문장과 질문별 근거 ID를 두 경로 모두에서 확인한다. 전체 합성 관찰은 [6종 비교표](../docs/evaluation/synthetic-comparison.md)에 기록했다.

## 2026-12-13 · 질문별 근거 ID와 5-1 파일 ID 확인

- [그래프 상태](src/graph/state.ts)와 [합의 노드](src/graph/nodes.ts)가 `interviewQuestionsWithEvidence`를 저장한다. 질문 생성 시 사실 또는 이견에서 실제 근거 ID를 함께 가져오고, 기존 발행에 넘기는 문장 배열도 같은 목록에서 만든다. 이 구조를 서버 응답 변환에서 사용할 수 있다.
- [비교 테스트](test/graph/step5.compare.test.ts)의 5-1은 두 경로에서 같은 `driveFileId`로 서류를 한 번씩 조회하는지 확인한다. 수정 후 원본 타입 검사와 기존 비교 테스트 8개가 통과했다. 질문별 근거 단언의 통과 결과는 임시 복사본 기준이다.

## 2026-12-13 · 5-3 비교와 PostgreSQL 재개 확인

- [5-3 비교 테스트](test/graph/step5.compare.test.ts)는 금액 누락과 정책 조회 실패에서 조회 인자, `unknown` 판정 및 출처의 사유를 각각 확인한다. 판정이 같아도 이유를 보관하면 어떤 입력이나 정책을 확인할지 알 수 있다. 합성 비교 테스트 8개 통과.
- [PostgreSQL 실행기](src/persistence/screening-runner.ts)는 저장된 스레드를 읽어 시작, 재개, 완료 조회를 고른다. 기존 채널 검증에서 앱 프로세스를 바꿔 발행 직전부터 재개했다. Fastify 요청 연결과 동시 실행권은 [남은 구현](../ROADMAP.md#study-fastify)에서 다룬다.

## 2026-12-12 · 5단계 비교·6단계 실행기 반영, 브랜치를 `main` 하나로 정리

- 5단계: `buildIndependent`(독립 평가 1회 뒤 발행 또는 보류)와 `makeComparisonDeps`를 추가했다. `c3b`는 두 경로 모두 보류(재심의 0회 대 2회), `c3a`는 재심의에서 예외 조항을 얻은 협업 경로만 합의·발행한다.
- 6단계: `src/graph/runner.ts`의 `createScreeningRunner`(시작·조회·재개). 발행 실패 뒤 같은 `thread_id`로 발행부터 재개하고 카드는 1건만 생긴다. 새 `MemorySaver`에서는 같은 스레드가 비어 있다.
- 4A-⑥: `step4a-live.study.test.ts` 작성. `RUN_LANGFUSE_STUDY=1`일 때만 실행된다.
- 서버(Earth): `HR_LANGFUSE_TRACING=1`이면 합성 심사 실행을 Langfuse에 기록한다(`src/graph/index.ts`, `tracing.ts`, `server/main.ts`).
- 검사: `npm test` 빌드 통과, 그래프 44 통과·1 건너뜀, 서버 55/55. `dev` 브랜치는 삭제하고 `main`만 남겼다.

### 5단계 확장 · 현재 로컬 작업본의 비교 근거

- [5-1 비교 테스트](test/graph/step5.compare.test.ts)의 기술 판단과 처우 판정은 따로 저장된다. 저장된 검증문을 보면 협업 경로는 희망 처우의 예외 가능성을 재확인할 이견으로 넘긴다.
- 5-2는 이력서와 포트폴리오의 서로 다른 기간을 같은 사실의 출처로 남긴다. 두 경로에서 이견과 발행 차단을 함께 검사하므로 어느 근거가 후속 확인을 요구하는지 추적할 수 있다.
- 5-1·5-2의 2026-12-12 모의 검사와 당시 입력만 작성돼 있던 5-3의 최신 상태는 [현행 로드맵](../ROADMAP.md#step-5-results)에 기록했다.

## 2026-12-10 · PR #11 병합, 4A 로컬 기준 확정

[PR #11](https://github.com/kssk3/HR-Langgraph-project/pull/11)이 `main` `7b4d866`에 병합됐다.

- 실행을 시작할 때 역할별 프롬프트 버전을 고정하고 재심의에서도 유지한다. Langfuse 프롬프트 조회, OpenAI 심사 어댑터와 단계 추적 코드가 들어갔다. 추적 전송은 합성값과 로컬 HTTP 수신기로 확인했다.
- 처우 조회는 연간 원화 금액을 사용한다. `5,500만 원`은 `55,000,000`으로 전달하고, 금액이 모호한 사례는 기존 `unknown` 경로로 보낸다.
- `npm test`가 TypeScript 빌드와 그래프·서버 검사를 실행한다. 남은 5단계 B안 비교와 6단계 실행기·복원 검증은 [로드맵](../ROADMAP.md)에 따라 kssk3가 진행한다.

## 2026-12-10 · 4A 착수 당시 기록

아래 작업 트리, 미병합 항목과 검사 건수는 PR #11 병합 전 시점의 기록이다.

기준 커밋은 `1c6cbcd`이고, 아래 변경은 아직 커밋하지 않은 작업 트리에 있다. `1c6cbcd`에는 그래프 테스트가 없고 `buildGraph`, `subgraphs/`, `retry.ts`, `src/prompts/` 전체, `step1~4` 테스트도 없다. 즉 2~4단계 구현 전체가 커밋되지 않은 상태이고, 아래 "고친 것"은 그 작업 트리 안에서 오늘 바뀐 부분이다.

### 1. 리뷰에서 찾은 버그 수정 (1~3단계)

전체 리뷰와 보안 리뷰를 한 뒤 발견한 문제를 고쳤다. B1~B3은 독립 검토자의 1·2차 검토를, R1-2·R1-3은 2차 검토에서 수정 확인을 받았다. R1-3의 최종 주석은 마지막 검토 뒤에 다듬어 주장 대조만 받았다. R1-1 구현은 다음 목표(7절)의 1차 검토에서 확인했다. 보안 리뷰에서는 조치가 필요한 문제를 찾지 못했다.

| 번호 | 파일 | 무엇이 문제였나 | 어떻게 바꿨나 | 왜 |
| --- | --- | --- | --- | --- |
| B1 | `test/graph/step3.test.ts` | 테스트 도우미가 `openIssues`를 `reasons` 항목 안에 넣었다. 실행하면 합의 노드가 `t.openIssues is not iterable`로 멈췄다. | `openIssues`를 `Review`의 최상위 필드로 옮겼다. | `Review` 타입에서 `openIssues`는 최상위 필드다. vitest는 타입을 검사하지 않아 실행해 보고서야 드러났다. |
| B2 | `test/graph/step3.test.ts` | 변형 A 테스트가 변형 B의 기대값(발행 0건, 미해결 이견 1건)을 확인했고, 변형 B 테스트는 없었다. | 변형 A는 "재심의 1회 후 발행 1건"으로 고치고 변형 B 테스트를 추가했다. | 로드맵 3단계는 두 변형의 결과를 따로 정한다. 섞여 있으면 테스트가 실패해도 원인을 알 수 없다. |
| B3 | `src/graph/subgraphs/verification.ts` | 재심의 라운드마다 서류를 다시 추출해, 재확인으로 고친 같은 id의 사실을 원문 값이 덮어썼다. 추출이 3번 일어났다. | 첫 진입에서만 추출하도록 `extract` 플래그를 두었다. | 재확인 결과가 사라지면 심사위원이 같은 이유로 계속 보류해 `needs_review`로 잘못 끝난다. |
| R1-2 | `src/graph/subgraphs/verification.ts` | B3를 고친 뒤에는 재심의 때 처우 조회까지 건너뛰어, 희망 연봉이 바뀌어도 예전 판정으로 발행했다. | 재심의 라운드에서는 추출만 건너뛰고, 부모의 최신 사실을 넣어 처우를 다시 조회한다. 처우 조회는 최신 `f-pay`(`findLast`)를 읽는다. | 처우 판정은 항상 최신 사실을 따라야 한다. 사용자가 "추출만 건너뛰기"를 선택했다. |
| R1-3 | `src/graph/state.ts` | `upsertBy(id)` 리듀서는 같은 id면 덮어쓴다. 출처가 다른 두 주장이 하나로 합쳐질 수 있다는 지적을 받았다. | 리듀서는 그대로 두고 사실 id 규칙을 주석으로 정했다. 같은 id는 같은 주장이고 나중 값이 이긴다. 서로 다른 id는 추출 시점에 출처끼리 엇갈릴 때만 쓴다. | 재확인이 주장을 바로잡을 때 같은 id를 써야 처우 조회가 고친 값을 읽는다. 사용자가 "같은 id = 같은 주장"을 선택했다. |
| R1-1 | `src/graph/retry.ts`, `nodes.ts`, `verification.ts` | `withRetry`가 있었지만 아무 데서도 쓰지 않아, "도구 재시도는 라운드 횟수를 올리지 않는다"는 기준을 증명하지 못했다. | `deps.recheck`와 `deps.checkBand` 호출을 노드 안에서 `withRetry`로 감쌌다. (kssk3 직접 구현) | 재시도를 그래프 재진입이 아니라 노드 안에서 처리해야 `reconciliationAttempts`가 오르지 않는다. |

주석 오타도 함께 고쳤다(`nodes.ts`, `deps.ts`, 4A 주석의 `숫자ㅏ`).

### 2. 늘어난 테스트

지금 그래프 테스트는 14개다(step1 1 · step2 2 · step3 6 · step4 5). 오늘 추가하거나 고친 테스트는 아래와 같다.

| 파일 | 추가된 테스트 | 왜 |
| --- | --- | --- |
| `step2.test.ts` | 출처가 다른 두 주장이 서로 다른 id로, 문서·페이지 정보와 함께 모두 남는다. | R1-3의 사실 id 규칙을 고정하는 특성 테스트다. 코드를 바꾸지 않아도 처음부터 통과했다. |
| `step3.test.ts` | 변형 B: 2회 후 `needs_review`, 카드 0건, 이견 1건 | B2 |
| `step3.test.ts` | 재심의 라운드에서 재추출하지 않고 고친 사실이 유지된다. | B3의 회귀 테스트. 수정 전에는 실패했다. |
| `step3.test.ts` | 재확인으로 희망 연봉이 바뀌면 처우를 최신 값으로 다시 조회한다(조회 2회, 금액 5,500만 → 6,500만 원). | R1-2의 회귀 테스트. |
| `step3.test.ts` | `recheck`·`checkBand`가 한 번 실패해도 재시도로 끝나고 횟수는 그대로다(2개). | R1-1, kssk3 직접 작성 |
| `step4.test.ts` | 팩트에 없는 근거 id는 `openIssues`로 옮긴다 / 근거가 빠지면 판정이 같아도 2회 후 `needs_review` | 4단계 완료 기준. 모델이 지어낸 팩트 id를 근거로 인정하지 않기 위해서다. |
| `step4.test.ts` | 근거가 하나도 없는 `pass`/`fail` 판정은 `openIssues`에 남긴다 | 7절 문제 1의 회귀 테스트. 수정 전에는 실패했다. |
| `step4.test.ts` | '근거 없는 판정' 표시는 면접 질문으로 쓰지 않아, 팩트가 부족하면 보류된다 | 7절 문제 2의 회귀 테스트. 수정 전에는 발행 1건으로 실패했다. |
| `step4.test.ts` | 저장한 버전은 레이블이 옮겨가도 그대로다 | 4A 테스트(`pinPrompts` 함수 단위). 학습 노트의 4A 예시를 옮겨 둔 것이다. |

B3 회귀 테스트의 처우 조회 기대값은 1회에서 2회로 바뀌었다. 버그 때문이 아니라 R1-2에서 "처우는 매 라운드 다시 조회"하기로 설계를 정했기 때문이다.

### 3. 4단계 프롬프트와 응답 검증 (kssk3 직접 구현)

- `src/prompts/reviewSchema.ts`: 심사 응답 형식(zod 스키마)
- `src/prompts/tech.ts`: 기술 역할 프롬프트
- `src/prompts/hr.ts`: HR 역할 프롬프트. 7줄 프롬프트 문장에 오타(`팩트가ㅏ`)가 남아 있고, 이 문장은 모델에 그대로 전달된다.
- `src/prompts/toReview.ts`: 모델 응답을 `ReviewSchema`로 검증하고, 팩트에 없는 근거 id를 댄 이유를 `openIssues`로 옮긴다.

### 4. 4A 착수: 프롬프트 버전 고정 자리

| 파일 | 변경 | 왜 |
| --- | --- | --- |
| `src/prompts/pins.ts` | 새 파일. `pinPrompts(lookup)`는 역할별 숫자 버전을 한 번에 조회한다. | 레이블(`production`)은 움직이므로, 심사 시작 시 숫자 버전으로 바꿔 저장해야 재심의와 재시작 뒤에도 같은 프롬프트를 쓴다. |
| `src/graph/nodes.ts` | `mainSupervisor` 첫 진입에서 `s.promptVersions ?? withRetry(() => deps.pinPrompts())`로 버전을 고정한다. (kssk3 직접 구현) | 첫 진입은 심사마다 한 번만 실행된다. 입력으로 버전을 받았으면 그 값을 유지한다. |
| `src/graph/state.ts` | `promptVersions: Pins \| null` 상태 키 추가 | 상태에 있어야 체크포인트에 함께 저장된다. |
| `src/graph/deps.ts` | `pinPrompts` 의존성 추가, `draftReview`에 `pins` 인자 추가 | 실제로는 Langfuse, 테스트에서는 고정 값을 주입한다. |
| `src/graph/subgraphs/peer.ts`, `build.ts` | `draftReview` 호출에 `s.promptVersions` 전달 | 고정한 버전을 심사위원까지 전달하는 통로 |
| `src/graph/build.ts` | `NodeObserver` 타입과 `buildGraph`의 세 번째 인자(기본값은 그대로 실행) | 나중에 Langfuse 추적을 끼우는 자리다. 지금은 `verification`, `peer_review` 두 서브그래프 노드만 감싼다. 기본값이 있어 기존 호출과 테스트는 바뀌지 않는다. |
| `test/graph/fixtures.ts` | 가짜 `pinPrompts` 추가 | `Deps`에 필드가 늘었기 때문이다. |

**아직 남은 것:** 4A 테스트 파일(`step4a.test.ts`)이 저장소에 없다. `pinPrompts` 함수는 `step4.test.ts`에서 확인하지만, 그래프 경로(`mainSupervisor` → `promptVersions` → `draftReview`의 `pins`)는 아직 저장소 테스트로 보호되지 않는다. 학습 노트의 4A 테스트 4개와 `tracing.ts`를 지금 코드의 사본에 추가해 돌리면 모두 통과한다(아래 검증 참고). Langfuse 프롬프트 조회(`source.ts`, `langfuse.ts`), 추적(`tracing.ts`), 그래프에 연결된 실제 모델 심사도 아직 없다.

`nodes.ts`의 첫 진입 주석은 아직 "기준 버전만 정하고 지나간다"라고 되어 있다. 지금은 프롬프트 버전도 고정하므로 주석을 고치면 좋다.

### 5. 순환 의존 수정

- **문제:** `state.ts`·`deps.ts`가 `../prompts/pins.js`를 가져오면서, 원래 있던 `prompts/toReview.ts → graph/types.ts`와 합쳐져 두 폴더가 서로를 가져오게 됐다. 아키텍처 게이트가 `coupling/cycle` 경고(`COUP-362557f66f60`)를 냈다. 이 파일을 가져온 위치는 학습 안내서가 잘못 알려 준 것이었다.
- **수정:** `Role`·`Pins` 타입을 `src/graph/types.ts`로 옮기고, `pins.ts`는 그 타입을 다시 내보낸다. `state.ts`·`deps.ts`는 `./types.js`에서 가져온다.
- **이유:** `Pins`는 그래프 상태에 저장되는 값의 모양이므로 그래프 모듈에서 타입을 관리한다. 의존 방향을 `prompts → graph` 하나로 두면, 프롬프트 저장소를 바꿔도 그래프 모듈은 영향을 받지 않는다.
- **앞으로의 규칙:** `src/graph`는 `src/prompts`를 가져오지 않는다. 실제 모델 심사 파일처럼 프롬프트·스키마를 쓰는 코드는 `src/prompts`에 둔다.

### 6. 패키지

`package.json`에 `@langchain/openai`, `@langfuse/client`·`otel`·`tracing` 6.2.0, `@opentelemetry/sdk-node` 0.223.x, `@opentelemetry/api` 1.9.x가 추가됐다. `@opentelemetry/sdk-node` 최신 0.302는 OTel 3.x를 써서 `@langfuse/otel` 6.2.0(OTel 2.x 요구)과 맞지 않으므로 0.223 대로 고정한다. 함께 추가된 `langchain`은 지금 가져오는 코드가 없다. 서버 계획상 `package.json`과 잠금 파일은 서버 담당 소유이고 수정자를 한 명으로 정하므로, 이 의존성 추가(6개, 잠금 파일 약 1,050줄)는 서버 담당과 합의가 필요하다.

### 7. 리뷰 지적 수정: 근거 없는 판정 발행 막기

이 절의 두 문제는 이 목표의 독립 검토 1차(문제 1)와 2차(문제 2)에서 나왔다. 1절 표의 번호(R1-1 등)는 이전 목표의 번호라 여기서는 쓰지 않는다.

**문제 1**

- **문제:** 두 심사위원이 모두 `{ verdict: "pass", reasons: [], openIssues: [] }`처럼 근거 없이 판정하면, 응답 검증을 통과하고 합의되어 근거 없는 "통과"가 발행됐다. 근거 id가 틀린 이유는 이미 `openIssues`로 옮겼지만, 이유가 아예 없는 경우는 막지 못했다. 독립 리뷰(이 목표의 1차 검토)가 재현으로 확인했다.
- **수정:** `src/prompts/toReview.ts`에서 `hold`가 아닌 판정에 남은 근거가 0개면 `"확인 필요: 근거 없는 판정"`을 `openIssues`에 넣는다. 그러면 기존 규칙대로 합의하지 않고 재확인으로 보내며, 2회 후에도 남으면 `needs_review`로 끝난다.
- **이유:** 로드맵 4단계는 "주장마다 근거를 대고, 불확실하면 열린 항목에 남긴다"를 요구한다. 형식 오류로 실행을 실패시키는 방법(스키마 조건)이나 합의 노드에서 막는 방법도 있었지만, 기존 "근거 없는 이유 → openIssues" 흐름과 같은 자리에서 처리하도록 kssk3가 (a)안을 골랐다.

**문제 2 (문제 1의 수정이 만든 문제)**

- **문제:** 문제 1에서 넣은 열린 항목 문구가 이견 주제가 되고, 합의 노드가 이 주제로 면접 질문을 만든다. 팩트가 2개 이하이면 `"[확인 필요] 확인 필요: 근거 없는 판정 - 구체적으로 설명해 주세요."`가 3번째 질문으로 채워져 발행됐다. 원래는 질문을 3개 채울 수 없으니 `needs_review`로 보류해야 하는 상황이다.
- **수정:** 문구를 `src/graph/types.ts`의 상수 `GROUNDLESS_VERDICT_TOPIC`으로 옮겼다. `toReview.ts`는 이 상수를 쓰고(`prompts → graph` 방향이라 허용됨), `nodes.ts`의 면접 질문 필터가 내부 주제 `verdict`, `interview-questions`와 함께 이 주제도 거른다.
- **이유:** 사람에게 보이는 메모와 내부 표시가 같은 자유 문자열이면 필터가 놓친다. 내부 표시는 그래프 모듈에 있는 상수 하나로 관리한다.

### 검증 (2026-12-10 실행)

| 검사 | 결과 |
| --- | --- |
| `npx tsc -p tsconfig.json --noEmit` | 통과 |
| `npx vitest run test/graph` | 14/14 통과 |
| `npm test` (서버) | 49/49 통과 |
| 아키텍처 게이트 (`code-analysis check`) | 종료 코드 0, 새 경고 없음 |
| 학습 노트의 4A 테스트 4개와 `tracing.ts`를 7절 수정 전 코드 사본에 추가해 실행 (저장소 밖 임시 사본) | 16/16 통과(당시 그래프 테스트 12개 + 4A 4개). 심사 도중 레이블이 옮겨가도 재심의는 처음 고정한 버전을 쓴다. |

**검증하지 않은 것:** 실제 Langfuse·모델·PostgreSQL 호출. 1절은 이전 목표의 독립 검토를, 재시도 구현·4단계·4A 변경·순환 의존 수정과 7절 문제 1의 수정은 이 목표의 1·2차 검토를 받았다. **7절 문제 2의 수정은 검토 예산을 다 쓴 뒤에 한 것이라 독립 검토를 받지 않았다.**

### 병합 전 확인할 것

- **4A 테스트가 저장소에 없다.** 버전 고정 코드는 동작하지만(임시 사본에서 확인), 병합 전에 `step4a.test.ts`를 추가해 저장소 테스트로 고정할지 정해야 한다. 이 테스트는 `tracing.ts`를 가져오므로 함께 추가해야 한다.
- **`src/adapters/openai-review.ts`(추적 안 됨)**는 서버 담당 경로에 있다. 어디서도 쓰지 않고, 버전(`pins`)을 받지 않으며, 함수 이름에 오타(`dreftReviewLive`)가 있다. 4A에서 만들 `src/prompts/reviewers.live.ts`와 역할이 겹치므로 이번 병합에서 뺄지 서버 담당과 정해야 한다.
- **`backend/analysis-baseline.json`**은 AGENTS.md 규칙대로 지금 상태로 커밋하지 않는다. 작업을 커밋한 뒤 kssk3가 다시 생성하고, Astra가 변경과 함께 커밋한다.
- **브랜치:** [통합 계획](../docs/INTEGRATION_PLAN.md)(승인 대기)은 그래프 작업을 `feat/backend-graph`에서 하고 `integration/<날짜>`에서 병합 검증한 뒤 main에 반영하도록 제안한다. main 반영 방식(직접 병합 / PR)은 아직 정하지 않았다. 지금 작업은 `main` 작업 트리에 있다. 커밋·푸시·PR은 Astra가 맡는다.
- 학습용 코드 노트 `ROADMAP_CODE.local.md`는 `.gitignore`의 `*.local.md` 규칙 때문에 병합되지 않는다.
