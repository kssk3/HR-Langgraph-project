# PLAN_GOAL · 지금 어디까지 왔고 무엇이 남았나

- 기준일 · 2026-12-12
- 기준 브랜치 · **`main` 하나만** 씁니다. 원래 폴더 `hr-langgraph-mini-project`에서 `main` 그대로 작업합니다.
- 목표 · 같은 이력서 자료로 **독립 평가**와 **교차 검토·재심의**를 비교하고, LangGraph로 구현해 Langfuse로 실행을 추적합니다. ([프로젝트 계획](docs/PLAN.md))

> **▶ 지금 할 일 하나** · [`backend/test/graph/step5.compare.test.ts`](backend/test/graph/step5.compare.test.ts) 맨 아래에 **"첫 평가에서 합의"** 비교 테스트를 추가합니다. 설명은 [ROADMAP 5단계 확장](backend/ROADMAP.md#step-5-cases)에 있습니다.

## 1. 진행 체크

### 그래프 (kssk3 손코딩)

| | 단계 | 결과 | 근거 |
| --- | --- | --- | --- |
| ✅ | 1. 상위 상태와 정상 경로 | 합의 → 판정 1건, 질문 3개 발행 | `step1.test.ts` |
| ✅ | 2. 서브그래프와 상태 연결 | 서류 검증·교차 검토 서브그래프, 출처별 주장 보존 | `step2.test.ts` |
| ✅ | 3. 이견과 재심의 | 변형 A(재확인 1회 후 합의)·B(2회 후 `needs_review`), 도구 재시도는 라운드 미증가 | `step3.test.ts` |
| ✅ | 4. 프롬프트와 출력 형식 | 근거 없는 판정·`openIssues`가 합의를 막음 | `step4.test.ts` |
| ✅ | 4A. 버전 고정과 추적 코드 | 재심의는 최초 버전, 새 실행은 새 버전. 추적 필터·로컬 전송 확인 | `step4a*.test.ts` |
| ✅ | 4A-⑥. 실서비스 실습 코드 | `step4a-live.study.test.ts` 작성 완료 (`RUN_LANGFUSE_STUDY=1`일 때만 실행, 평소엔 건너뜀) | 실제 실행 결과는 아래 남은 작업 4번 |
| ✅ | 5. 두 방식 비교 · `c3b` | 독립 평가: 초안 2회·재심의 0회·보류. 협업: 초안 6회·재심의 2회·보류. 둘 다 카드 0건 | `step5.compare.test.ts` |
| ✅ | 5. 두 방식 비교 · `c3a` | 재심의에서 예외 조항을 얻으면 협업 경로만 합의·발행 1건 | `step5.compare.test.ts` |
| 🔶 | 5+. 합성 사례 6개 비교표 | 2개(`c3a`, `c3b`) 완료, 4개 남음 | [docs/PLAN.md 5절](docs/PLAN.md) |
| ✅ | 6. 실행기와 재시작 복원 (`MemorySaver`) | 발행 실패 뒤 같은 `thread_id`로 발행부터 재개, 카드 1건. 새 저장소에선 빈 상태 | `runner.ts`, `step6.test.ts` |

### 서버 (Earth)

| | 단계 | 결과 |
| --- | --- | --- |
| ✅ | 1. 연결 계약 초안 | `docs/contracts/` 예시 (잠정) |
| ✅ | 2. 최소 서버 흐름 | Fastify 접수(`202`)·조회, PostgreSQL 저장, 보류 승인, 실행 실패 저장 |
| ✅ | Langfuse 서버 추적 | `HR_LANGFUSE_TRACING=1`일 때 합성 실행 1건을 `run-synthetic-screening`으로 기록. Cloud 수신 확인 (기본값 꺼짐) |
| ⬜ | 3. 실행 재개와 중복 방지 | `PostgresSaver` 미도입, 실제 그래프 미연결 (모의 실행기 사용 중) |
| ⬜ | 4. 외부 도구 연결 | Notion 카드 어댑터 코드만 있음. Drive·처우 MCP 연결과 실제 호출 미검증 |
| ⬜ | 5. B안 비교 결과 인계 | 그래프 비교표 이후 |

### 프런트엔드 (Mars) · 처우 MCP

| | 항목 | 결과 |
| --- | --- | --- |
| ✅ | F1~F7 | 화면 구현, 로컬 Fastify 연결, 폴링 중단 표시 |
| ✅ | 처우 MCP | `check_compensation_band` 도구와 가상 정책 |

### 마지막 검사 (이 문서를 올린 커밋에서 실행)

- `backend/`에서 `npm test` · TypeScript 빌드 통과, 그래프 테스트 **44 통과 · 1 건너뜀**(실서비스 실습), 서버 테스트 **55/55** 통과
- 실제 OpenAI·Notion·Drive 호출은 하지 않았습니다.

## 2. 남은 작업 순서

| 순서 | 할 일 | 담당 | 완료 기준 |
| --- | --- | --- | --- |
| **1** | **5+. 나머지 합성 사례 4개 비교** (첫 번째: 첫 평가에서 합의) | kssk3 | 사례별 판정·놓친 이견·재심의/보류 적절성 비교표 |
| 2 | `PostgresSaver` 도입과 실행기 서버 연결 | Earth + kssk3 | 프로세스 재시작 뒤 같은 스레드 재개, 라운드 기록 1건 |
| 3 | Fastify 로그와 Langfuse `traceId` 연결 (계획만 있음) | Earth | 서버 로그의 `traceId` 하나로 Cloud에서 같은 실행을 찾음 |
| 4 | 4A-⑥ 실습 실제 실행 | kssk3 | 가명 `runId`로 Cloud 추적 확인, 원문·연락처 미전송 |
| 5 | Drive → 처우 조회 → 심사 → Notion 실제 연결 | Earth | 테스트 Notion 카드 1건, 반복 요청에도 중복 없음 |
| 6 | 최종 비교 결과 기록 | 전체 | 고정 응답·실제 모델·실제 서비스 결과를 따로 표시 |

## 3. 확인이 필요한 위험

- 서버 상태 저장 재시도가 끝내 실패하면 작업이 `queued`로 남을 수 있다는 지적이 있었습니다. 재시도는 들어갔지만 이 경우가 해결됐는지는 아직 확인하지 않았습니다.
- Archify 엄격 검사에 기존 경고 2건(서버 복잡도·모듈 의존)이 남아 있습니다. `backend/analysis-baseline.json`은 kssk3가 다시 생성합니다.

## 4. 브랜치·작업 폴더 기준

- 원격 브랜치는 **`main` 하나**입니다. 작업은 원래 폴더의 `main`에서 하고, 올릴 때만 짧은 작업 브랜치 → PR → `main` 병합 → 작업 브랜치 삭제 순서로 반영합니다.
- 다른 작업 폴더(git worktree)는 없습니다.
- 상세 손코딩 안내 · [backend/ROADMAP.md](backend/ROADMAP.md) (남은 단계만) · 변경 이력 · [backend/GRAPH_CHANGELOG.md](backend/GRAPH_CHANGELOG.md)
