# PLAN_GOAL · 지금 어디까지 왔고 무엇이 남았나

- 기준일 · 2026-12-12
- 기준 브랜치 · `main` (`dev`를 거쳐 PR로 반영). 원래 폴더 `hr-langgraph-mini-project`에서 `main` 그대로 작업합니다.
- 목표 · 같은 이력서 자료로 **독립 평가**와 **교차 검토·재심의**를 비교하고, LangGraph로 구현해 Langfuse로 실행을 추적합니다. ([프로젝트 계획](docs/PLAN.md))

> **▶ 지금 할 일 하나** · [`backend/test/graph/step5.compare.test.ts`](backend/test/graph/step5.compare.test.ts) 마지막 `});` 아래에 독립 평가 테스트를 추가합니다. 설명과 예상값은 [ROADMAP 5단계](backend/ROADMAP.md#step-5)에 있습니다.

## 1. 진행 체크

### 그래프 (kssk3 손코딩)

| | 단계 | 결과 | 근거 |
| --- | --- | --- | --- |
| ✅ | 1. 상위 상태와 정상 경로 | 합의 → 판정 1건, 질문 3개 발행 | `step1.test.ts` |
| ✅ | 2. 서브그래프와 상태 연결 | 서류 검증·교차 검토 서브그래프, 출처별 주장 보존 | `step2.test.ts` |
| ✅ | 3. 이견과 재심의 | 변형 A(재확인 1회 후 합의)·B(2회 후 `needs_review`), 도구 재시도는 라운드 미증가 | `step3.test.ts` |
| ✅ | 4. 프롬프트와 출력 형식 | 근거 없는 판정·`openIssues`가 합의를 막음 | `step4.test.ts`, PR #10 |
| ✅ | 4A. 버전 고정과 추적 코드 | 재심의는 최초 버전, 새 실행은 새 버전. 추적 필터·로컬 전송 확인 | `step4a*.test.ts`, PR #11 |
| ⬜ | 4A-⑥. 실제 Langfuse·OpenAI 확인 | 코드만 있음. 실제 서비스 호출 미검증 | 6단계 실행기와 함께 진행 |
| 🔶 | 5. 두 방식 비교 | 협업 경로 `c3b` 테스트 완료(재심의 2회, 보류, 카드 0건, 이견 1건). **독립 평가 테스트 미작성** | `step5.compare.test.ts` 34~52행 |
| ⬜ | 5+. 합성 사례 6개 비교표 | 미시작 | [docs/PLAN.md 5절](docs/PLAN.md) |
| ⬜ | 6. 실행기와 재시작 복원 | `src/graph/runner.ts`, `test/graph/step6.test.ts` 없음 | [ROADMAP 6단계](backend/ROADMAP.md#step-6) |

### 서버 (Earth)

| | 단계 | 결과 |
| --- | --- | --- |
| ✅ | 1. 연결 계약 초안 | `docs/contracts/` 예시 (잠정) |
| ✅ | 2. 최소 서버 흐름 | Fastify 접수(`202`)·조회, PostgreSQL 저장, 보류 승인, 실행 실패 저장 (PR #3, #12) |
| ⬜ | 3. 실행 재개와 중복 방지 | `PostgresSaver` 미도입, 실제 그래프 미연결 (모의 실행기 사용 중) |
| ⬜ | 4. 외부 도구 연결 | Notion 카드 어댑터 코드만 있음. Drive·처우 MCP 연결과 실제 호출 미검증 |
| ⬜ | 5. B안 비교 결과 인계 | 그래프 5단계 이후 |

### 프런트엔드 (Mars) · 처우 MCP

| | 항목 | 결과 |
| --- | --- | --- |
| ✅ | F1~F6 | 계획, 실행 환경, API 호출부, 모의 서버, 화면 방향 선택, 화면 구현 (PR #1, #4, #5) |
| ✅ | F7 | 로컬 Fastify 연결과 폴링 중단 표시 (PR #6, #7, #8, #13) |
| ✅ | 처우 MCP | `check_compensation_band` 도구와 가상 정책 (PR #2) |

### 마지막 검사 (이 문서를 올린 브랜치에서 실행)

- `backend/`에서 `npm test` · TypeScript 빌드 통과, 그래프 테스트 **41/41**, 서버 테스트 **52/52** 통과
- 실제 OpenAI·Langfuse·Notion·Drive 호출은 하지 않았습니다.

## 2. 남은 작업 순서

| 순서 | 할 일 | 담당 | 완료 기준 |
| --- | --- | --- | --- |
| **1** | **5단계 독립 평가 테스트** | kssk3 | `c3b` 독립 평가: 초안 2회, 재심의 0회, `needs_review`, 카드 0건 테스트 통과 |
| 2 | 합성 사례 6개로 두 방식 비교 | kssk3 | 사례별 판정·놓친 이견·재심의/보류 적절성 비교표 |
| 3 | 6단계 그래프 실행기 (`MemorySaver`) | kssk3 | 같은 `thread_id`로 재개, 발행 실패 뒤 같은 키로 한 건만 발행 |
| 4 | `PostgresSaver` 도입과 실행기 서버 연결 | Earth + kssk3 | 프로세스 재시작 뒤 같은 스레드 재개, 라운드 기록 1건 |
| 5 | Langfuse·OpenAI 실제 확인 (4A-⑥) | kssk3 | 가명 실행 ID로 추적 확인, 원문·연락처 미전송 |
| 6 | Drive → 처우 조회 → 심사 → Notion 실제 연결 | Earth | 테스트 Notion 카드 1건, 반복 요청에도 중복 없음 |
| 7 | 최종 비교 결과 기록 | 전체 | 고정 응답·실제 모델·실제 서비스 결과를 따로 표시 |

## 3. 확인이 필요한 위험

- 서버 상태 저장 재시도가 끝내 실패하면 작업이 `queued`로 남을 수 있다는 지적이 있었습니다. PR #12에서 재시도가 들어갔지만 이 경우가 해결됐는지는 아직 확인하지 않았습니다.
- Archify 기본 검사에 서버 복잡도·모듈 의존 경고 2건이 남아 있습니다. 이번 변경 전 `main`에도 같은 경고가 있었습니다.

## 4. 브랜치·작업 폴더 기준

- 원격 브랜치는 `main`, `dev` 두 개만 씁니다. 새 작업은 `dev`에서 브랜치를 만들고 PR → `dev` → `main` 순서로 반영합니다. ([통합 계획](docs/INTEGRATION_PLAN.md))
- 원래 폴더는 `main`. 다른 작업 폴더(git worktree)는 없습니다.
- 상세 손코딩 안내 · [backend/ROADMAP.md](backend/ROADMAP.md) (남은 단계만) · 변경 이력 · [backend/GRAPH_CHANGELOG.md](backend/GRAPH_CHANGELOG.md)
