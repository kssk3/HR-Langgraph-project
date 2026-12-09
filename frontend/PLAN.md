# 프런트엔드(Astro) 계획

- 버전 1 · 2026-12-09 · 상태: 계획(승인 대기, 구현 전)
- 담당: Mars (프런트엔드 · 통합 QA)
- 읽은 문서: [README](../README.md), [프로젝트 계획](../docs/PLAN.md), [인계](../docs/handoff.md), [서버 계획](../backend/SERVER_PLAN.md), [공통 계약·평가 범위](../docs/scope-hr-langgraph.md), [근거 검증 계획](../docs/EVIDENCE_PLAN.md)
- 적용한 계약: `POST /v1/candidate/screen`, `GET /v1/candidate/{thread_id}/dossier` ([프로젝트 계획 3절](../docs/PLAN.md))

## 1. 범위

| 구분 | 내용 |
| --- | --- |
| 하는 일 | Astro + TypeScript 실행 환경, 심사 제출, 진행 상태·라운드별 평가·이견 조회, 발행된 Notion 링크 표시 |
| 하지 않는 일 | 판정·합의·재심의 계산(서버 응답을 그대로 표시), 그래프·프롬프트 작성(kssk3), 서버·MCP 구현 |
| 편집 경로 | `frontend/` 만. `docs/` 예시 변경은 문서 담당에게 요청 |
| 독립성 | 자체 `package.json`·잠금 파일·빌드·테스트. 다른 폴더 소스 import 금지, HTTP 계약으로만 연결 |

## 2. 입력 (다른 담당에게 받을 것)

| 입력 | 제공 | 필요 시점 |
| --- | --- | --- |
| 상태별 dossier 응답 JSON 예시(접수·진행 중·보류 `needs_review`·실패·발행 완료·발행 확인 대기)와 오류 응답(400·403·404·409) | 문서 담당 (Scope Writer) | F3 전 |
| 모의 그래프 실행기 실행 방법, 포트, CORS 허용 출처 | 서버 담당 (Earth) | F7 전 |
| 화면 방향 선택 (A·B·C 중 하나) | kssk3 | F6 전 |

## 3. 단계와 완료 확인

| 단계 | 산출물 | 완료 확인 |
| --- | --- | --- |
| F1. 계획서 | 이 문서 | kssk3 승인 |
| F2. 실행 환경 | `package.json`, 잠금 파일, `astro.config.mjs`, `tsconfig.json`(strict), `.env.example`(`PUBLIC_API_BASE_URL`) | `npm ci && npm run build && npm run check` 통과 |
| F3. API 호출부 | `src/lib/api.ts`(제출·조회), 응답 런타임 검사, 오류 타입(입력 오류·권한·없음·충돌·서버·네트워크) | `docs/` 예시 JSON 전체로 단위 테스트 통과, 모르는 상태 값은 오류로 표시 |
| F4. 모의 서버 | `mock/` — `docs/` 예시를 그대로 돌려주고 상태 전이를 재현 | 진행 중 → 발행 완료(Notion URL), 진행 중 → `needs_review`(남은 이견), 발행 확인 대기, 같은 요청자의 키 재사용 시 409(작업 ID 없음), 새 키 접수 시 202와 새 작업 ID, 없는 작업 조회 시 404 재현 |
| F5. 화면 방향 결정 | A·B·C 안과 권장안(인사이트 노트·Refero 레퍼런스, 게슈탈트 행, 미리보기) | kssk3가 하나를 고름. **고르기 전에는 화면 코드를 쓰지 않음** |
| F6. 화면 구현 | 제출 폼, 상태 조회(폴링), 라운드별 평가·이견, Notion 링크 | 모의 서버로 E2E(Playwright) 통과, 폰 390px·데스크톱 1440px 실측 스크린샷 |
| F7. 서버 연결 | 서버 모의 실행기에 연결 | 같은 요청에 대해 서버 응답이 F3 검사를 통과(실제 모델·Notion·Drive 호출 없음) |

## 4. 화면에서 구분할 상태

접수됨 · 진행 중(라운드 n) · 합의·발행 완료(Notion 링크) · `needs_review`(남은 이견) · 발행 확인 대기 · 실패.
`unknown`이나 누락 값은 임의 값으로 채우지 않고 원인을 그대로 보여 줍니다.

## 5. 다음 담당에게 넘길 결과

- 요청에 쓴 입력, 화면에서 확인한 상태, 스크린샷과 E2E 결과 경로
- 서버 응답과 `docs/` 예시가 다를 때: 다른 필드와 어느 모듈 쪽인지

## 6. 브랜치

- 작업 브랜치: `feat/frontend` (main의 공통 문서 커밋에서 분기)
- 병렬 작업 시 worktree: `../hr-wt/feat-frontend`
- 통합 절차는 [통합 계획](../docs/INTEGRATION_PLAN.md)을 따릅니다.
