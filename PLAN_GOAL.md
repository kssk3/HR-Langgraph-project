# PLAN_GOAL · 지금 어디까지 왔고 무엇이 남았나

- 기준일 · 2026-12-13
- 기준 브랜치 · **`main` 하나만** 씁니다. 원래 폴더 `hr-langgraph-mini-project`에서 `main` 그대로 작업합니다.
- 목표 · 같은 이력서 자료로 **독립 평가**와 **교차 검토·재심의**를 비교하고, LangGraph로 구현해 Langfuse로 실행을 추적합니다. ([프로젝트 계획](docs/PLAN.md))

> **▶ 현재 기준** · [Fastify·LangGraph·PostgreSQL 합성 통합](ROADMAP.md#study-fastify)과 [6종 비교 기록](docs/evaluation/synthetic-comparison.md)을 완료했습니다. 다음 검증은 시험용 계정과 합성 서류를 정한 뒤 실제 OpenAI·Drive·Notion·Langfuse를 연결해 확인하는 일입니다.

## 1. 진행 체크

### 그래프 (kssk3 손코딩)

| | 단계 | 결과 | 근거 |
| --- | --- | --- | --- |
| ✅ | 1. 상위 상태와 정상 경로 | 합의 → 판정 1건, 질문 3개 발행 | `step1.test.ts` |
| ✅ | 2. 서브그래프와 상태 연결 | 서류 검증·교차 검토 서브그래프, 출처별 주장 보존 | `step2.test.ts` |
| ✅ | 3. 이견과 재심의 | 변형 A(재확인 1회 후 합의)·B(2회 후 `needs_review`), 도구 재시도는 라운드 미증가 | `step3.test.ts` |
| ✅ | 4. 프롬프트와 출력 형식 | 근거 없는 판정·`openIssues`가 합의를 막음 | `step4.test.ts` |
| ✅ | 4A. 버전 고정과 추적 코드 | 재심의는 최초 버전, 새 실행은 새 버전. 추적 필터·로컬 전송 확인 | `step4a*.test.ts` |
| ✅ | 4A-⑥. 실서비스 실습 코드 | `step4a-live.study.test.ts` 작성 완료 (`RUN_LANGFUSE_STUDY=1`일 때만 실행, 평소엔 건너뜀) | 실제 실행은 [로드맵 4A-⑥](ROADMAP.md#step-4a-6) |
| ✅ | 5. 두 방식 비교 · `c3b` | 독립 평가: 초안 2회·재심의 0회·보류. 협업: 초안 6회·재심의 2회·보류. 둘 다 카드 0건 | `step5.compare.test.ts` |
| ✅ | 5. 두 방식 비교 · `c3a` | 재심의에서 예외 조항을 얻으면 협업 경로만 합의·발행 1건 | `step5.compare.test.ts` |
| ✅ | 5+. 합성 사례 6종 비교 | 비교 테스트 8개 통과. 파일 ID 전달, 질문 근거, 5-3 두 입력의 사유 검증. 판정·이견·재심의·카드 건수 기록 | [사례별 비교표](docs/evaluation/synthetic-comparison.md) |
| ✅ | 6. 실행기와 재시작 복원 (`MemorySaver`) | 발행 실패 뒤 같은 `thread_id`로 발행부터 재개, 카드 1건. 새 저장소에선 빈 상태 | `runner.ts`, `step6.test.ts` |

### 서버 (Earth)

| | 단계 | 결과 |
| --- | --- | --- |
| ✅ | 1. 연결 계약 초안 | `docs/contracts/` 예시 (잠정) |
| ✅ | 2. 최소 서버 흐름 | Fastify 접수(`202`)·조회, PostgreSQL 저장, 보류 승인, 실행 실패 저장 |
| ✅ | Langfuse 서버 추적 | `HR_LANGFUSE_TRACING=1`일 때 합성 실행 1건을 `run-synthetic-screening`으로 기록. Cloud 수신 확인 (기본값 꺼짐) |
| ✅ | 3. 실행 재개와 중복 방지 | 합성 POST 202 → 실제 LangGraph → 같은 스레드로 완료·보류 조회. 작업자 2개의 중복 실행 차단과 PostgreSQL 프로세스 재시작 후 재개 확인 |
| 🔶 | 4. 외부 도구 연결 | 로컬 처우 MCP에서 정규 직무명과 정책 v1 확인. 시험용 Drive·OpenAI·Notion·Langfuse Cloud 통합 검증 남음 |
| ✅ | 5. B안 비교 결과 인계 | [고정 응답 6종 비교표](docs/evaluation/synthetic-comparison.md) 작성 |

### 프런트엔드 (Mars) · 처우 MCP

| | 항목 | 결과 |
| --- | --- | --- |
| ✅ | F1~F7 | 화면·로컬 Fastify 연결·폴링 중단 구현, 발행 확인 대기→완료 회귀 테스트 저장. 실제 그래프 API의 완료·보류 응답을 프런트 파서와 폴링 함수로 검증 |
| ✅ | 처우 MCP | `check_compensation_band` 도구와 가상 정책 |

### 검사 근거

- **이번 검사 (12월 13일)** · 로컬 `main`(`644871e`)의 저장된 작업본에서 5단계 비교 테스트 **8/8 통과**, 합성 사례 **6종**. [재현 명령](ROADMAP.md#step-5-results)
- **기존 검사 (12월 13일 Astra, HR-Project 1539번)** · 그래프 49 통과·실서비스 1 건너뜀, 서버 55/55, 프런트 단위 121/121·모의 브라우저 36/36, 처우 MCP 9/9. 첫 서버 검사에서 추적 비활성 사례 1건 실패 후 재검사 통과, 최초 실패 원인 미확정. 프런트·MCP는 임시 복사본에서 실행.
- **기존 PostgreSQL 실험 (같은 보고)** · 임시 DB를 유지하고 Node 프로세스를 바꿔 첫 발행 직전 실패 → 같은 심사 재개 → 완료 건 재조회. 첫 실행만 서류 추출 1회, 재개에서만 모의 카드 1건. DB 자체 재시작, 동시 실행권, 실제 Notion 응답 유실은 별도 확인.
- 위 검사는 합성 데이터 기준입니다. 실제 OpenAI·Langfuse Cloud·Drive·Notion 호출은 이번에 하지 않았습니다.

## 2. 남은 작업 순서

1. [4A-⑥과 외부 도구](ROADMAP.md#study-external)에서 시험용 Drive 파일과 Notion 데이터 소스, 승인 담당자를 확정합니다. 실제 모델 평가와 근거 추출에 합성 서류만 쓰고, 이 실행의 Langfuse Cloud 기록을 요청 로그의 `traceId`와 대조합니다.
2. 시험용 Notion에서 생성 응답 유실 뒤 발행 키로 같은 카드를 읽어 옵니다. 실제 발행 확인 대기→완료를 브라우저에서 확인합니다.
3. 고정 응답과 실제 모델·서비스의 결과를 구분해 비교표에 덧붙입니다.

## 3. 확인 범위

- [서버 통합 테스트](backend/test/server/tracing.test.mjs)는 합성 완료·보류, 동시 실행권, DB 자체 재시작 복구와 로컬 수신기의 추적 ID 일치를 확인합니다.
- API 기본값은 루프백 합성 실행입니다. 그래프의 모의 발행은 외부 카드가 아님을 HTTP에 `not_requested`로 표시합니다.
- Archify 경고와 판단 근거는 [서버 계획](backend/SERVER_PLAN.md)에 기록합니다. 기준 파일 승인과 원격 반영은 기존 담당 절차를 따릅니다.

## 4. 브랜치·작업 폴더 기준

- 원격 브랜치는 **`main` 하나**입니다. 작업은 원래 폴더의 `main`에서 하고, 올릴 때만 짧은 작업 브랜치 → PR → `main` 병합 → 작업 브랜치 삭제 순서로 반영합니다.
- 다른 작업 폴더(git worktree)는 없습니다.
- 상세 손코딩 안내 · [ROADMAP.md](ROADMAP.md) · 변경 이력 · [backend/GRAPH_CHANGELOG.md](backend/GRAPH_CHANGELOG.md)
