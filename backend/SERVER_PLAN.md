# Fastify 서버와 데이터 신뢰성 계획

2026-12-13 로컬 `main`(`644871e`)의 작업본 기준. 합성 Fastify가 실제 LangGraph를 실행하고 PostgreSQL에 완료·보류를 저장한다. 접수·조회, 중복 실행 차단, 작업자 종료와 DB 재시작 뒤 재개, 로컬 추적 ID, 처우 MCP를 확인했다. [현재 진행표](../PLAN_GOAL.md) · [인계서](../docs/handoff.md)

## 담당과 파일 경로

| 담당 | 제안 경로와 범위 | 인계 항목 |
| --- | --- | --- |
| Earth · 서버와 데이터 | `backend/src/server/`, `backend/src/persistence/`, `backend/src/adapters/`, `backend/test/server/`, 서버 마이그레이션, 백엔드 패키지와 실행 환경 설정 | 문서로 정리한 API 동작, 모의 그래프 실행기, 설정·검증 명령, 통합 후 추적 가능한 실제 연동 검사 결과 |
| kssk3 · 심사 동작 | `backend/src/graph/`와 `backend/src/prompts/`를 사용한다. [프로젝트 로드맵](../ROADMAP.md)에 맞춰 이 경로와 그래프 테스트 위치를 정한다. | 실행할 수 있는 그래프 진입점, 예상 진행 상태와 최종 상태, 실패하거나 보류된 실행의 의미 |

서버는 요청을 검증하고 작업을 저장한 뒤, 전달받은 그래프를 해당 `thread_id`로 실행하고 상태를 조회할 수 있게 한다. 판정, 질문, 분기 결과는 그래프가 기록한 값을 사용한다. 그래프 상태, 노드, 엣지, 리듀서, 프롬프트, 도구 호출 시점과 학습용 테스트는 kssk3가 담당한다. 백엔드, 프런트엔드, 처우 MCP 서버는 각각 독립적으로 실행하고 `docs/`의 HTTP와 MCP 예시에 맞춰 연결한다.

## 통합 단계와 검증 근거

| 단계 | 입력과 작업 | 인계할 검증 근거 |
| --- | --- | --- |
| 1. 역할과 연결 계약 합의 | 프로젝트 계획과 인계서를 바탕으로 JSON 필드 이름, 검증·오류 응답, 요청 키 적용 범위, 심사 기록 조회 권한, 반복 조회로 확인할 상태를 맞춘다. 그래프 입력, `thread_id`, 진행·최종 상태, 오류의 의미는 kssk3와 합의한다. | 접수 완료, 처리 중, 보류, 실패, 발행 완료에 대한 공통 요청·응답 예시를 마련한다. 심사 기록이 없거나 조회 권한이 없을 때의 API 응답을 정한다. |
| 2. 최소 서버 흐름 구현 | 모의 그래프 실행기와 별도 테스트용 PostgreSQL 데이터베이스로 Fastify를 시작한다. 설정과 JSON을 검증하고, `POST /v1/candidate/screen` 요청을 저장한 뒤 `202`를 반환하며, `GET /v1/candidate/{thread_id}/dossier`로 조회할 수 있게 한다. 판정과 질문 3개를 반환하는 합성 사례 한 건부터 시작한다. | 정상적으로 접수된 POST 1건과 같은 `thread_id`에 대한 GET 응답을 공통 JSON 예시 및 저장된 작업과 대조한다. 잘못된 입력, 조회 권한, 데이터베이스에 연결할 수 없는 상황을 확인한다. 프런트엔드 담당에게 모의 API 검사에 사용할 예시를 넘긴다. |
| 3. 실행 재개와 중복 방지 | 작성된 `openScreeningRunner`와 `makeGraphScreening`을 사용한다. 먼저 완료·보류 변환을 만들고 `startServer → buildApp({ runScreening: … })`에 연결한다. 작업 실행권과 만료 회수를 연결한다. | POST 202 뒤 같은 `thread_id`로 GET까지 확인한다. 현재 중복 POST 응답은 409다. 두 실행기가 같은 저장 작업을 중복 처리하지 않는지와 DB 자체 재시작을 별도로 확인한다. |
| 4. 외부 도구 연결 | 각 MCP 어댑터로 Google Drive, 처우 조회 도구, Notion을 연결한다. 실행마다 적용할 정책과 역할별 프롬프트의 버전을 고정한다. 실행 정보를 kssk3가 작성한 실행기에 전달하고, 실행기가 Langfuse 프롬프트 조회와 추적 기록 전송을 담당한다. | 테스트용 Drive에서 합성 PDF를 읽고, 버전이 명시된 처우 조회 결과를 받은 뒤, 테스트용 Notion에서 생성한 페이지를 다시 읽는다. 해당 실행의 민감정보를 제거한 추적 기록을 확인하고 아래의 발행 응답 유실 사례도 시험한다. 실제 프로토콜 버전과 도구 이름, 확인한 읽기·쓰기 권한을 기록한다. |
| 5. B안 비교 결과 인계 | 프로젝트의 첫 사례를 실행한다. 지원자는 기술 요건을 충족하며 희망 연봉은 처우 상한을 넘는다. 두 비교 경로에 같은 근거, 설정, 초기 평가를 사용한다. 비교 실험의 발행에는 모의 발행기를 쓴다. | 입력과 버전 ID, 초기 평가, 교차 검토나 재심의 중 바뀐 점, 마지막 분기와 그 근거를 사례 기록에 담는다. 고정 응답, 실제 모델, 실제 외부 서비스를 사용한 실행 결과는 각각 따로 기록한다. |

### 실패와 복구 사례

- **중복 접수.** 합의한 요청 키 범위에 데이터베이스의 고유 제약을 두고, 작업을 한 번의 원자적 삽입으로 저장하는 방식을 제안한다. 같은 요청이 다시 들어오면 검증된 내용을 최초 요청과 대조한다. 이 제약으로 동시 요청 두 건이 각각 작업을 만드는 일을 막는다. 접수 뒤 실행 전에 프로세스가 종료돼도 대기 작업을 저장해 두면 복구할 수 있다.
- **체크포인트에서 재시작.** 각 실행기는 그래프를 호출하기 전에 PostgreSQL에서 작업의 실행 권한을 확보해 같은 스레드의 실행이 겹치지 않게 한다. 어느 체크포인트에서 이어갈 수 있고, 재개한 작업이 라운드 ID를 중복 생성하지 않으려면 어떻게 해야 하는지 kssk3와 확인한다. 실행 직전과 확인한 체크포인트 직후에 각각 한 번씩 재시작한다. PostgreSQL 접속 성공으로 확인할 수 있는 범위는 연결 여부까지다.
- **발행 응답 유실.** 합의한 `thread_id`와 판정 버전 키를 사용하고, 같은 키에 대해 진행 중인 로컬 발행 시도는 한 건으로 제한한다. Notion에 카드가 만들어졌을 가능성이 있으면 해당 키로 조회해 존재가 확인된 페이지 ID와 URL을 재사용한다. 조회 결과로 생성 여부를 판단할 수 없으면 발행 시도를 대기 상태로 둔다. 응답이 유실되는 상황을 모의로 재현하고 테스트용 Notion에서 실제 조회 결과를 기록한 뒤 재시도에서 중복이 방지되는지 판단한다. 발행이 대기 중이거나 실패해도 저장된 판정은 조회할 수 있어야 한다.
- **보류 또는 근거 부족.** 현재 계획은 재심의 2회로도 해결되지 않으면 `needs_review`로 끝내고 최종 Notion 카드를 만들지 않는 방식을 제안한다. 희망 연봉이 없거나 정책을 조회할 수 없으면 처우 어댑터는 `unknown`과 그 이유를 남긴다. 보류 건의 발행 규칙을 공통 계약에서 확정한다. 도구 호출 오류로 재시도해도 재심의 횟수가 늘지 않는지 시험한다.

<a name="branches-integration-and-cleanup"></a>

## 브랜치 관리·통합·정리

1. 계획을 작성할 당시 작업 트리는 `main`의 `b566928`에 있었고 `docs/` 아래 Markdown 파일은 Git에서 추적하지 않았다. 구현용 작업 트리를 만들기 전에 공통 계약을 합의하고, 승인본을 공통 Git 기준 커밋에 반영한다. Git이 추적하지 않는 파일은 새 작업 트리로 복사되지 않는다.
2. 서버 작업 브랜치로 `feat/backend-server`를 제안한다. 그래프와 서버를 동시에 수정할 때는 kssk3가 별도 작업 트리에서 `feat/backend-graph`를 사용하도록 제안하고, 공용 백엔드 설정과 잠금 파일을 누가 수정할지 합의한다. 모의 실행기는 서버 담당 범위에 두고 사용자 작성 그래프를 연결하기 전에 통합한다. 프로젝트 전체의 브랜치 이름과 통합 브랜치는 팀이 결정한다.
3. 병합 제안은 통합 브랜치의 최신 커밋을 기준으로 확인한다. 병합 미리보기로 파일 내용의 충돌을 찾고, 계약 예시와 공유 설정을 살핀다. 통합 후보에서 서버 빌드·테스트, HTTP를 호출하는 쪽과의 호환성, 합성 사례의 그래프·API 경로에 해당하는 검사를 다시 실행한다. 외부 어댑터나 저장소가 관련되면 시험 환경에서 해당 실제 서비스의 동작이나 재시작 사례를 확인한다. 검사한 커밋과 결과를 기록한다.
4. 통합 뒤 작업 브랜치의 변경이 통합 브랜치에 들어갔는지, 작업 트리에 아직 공유하지 않은 변경이나 보존할 파일이 남아 있지 않은지 확인한다. 그 작업 트리는 강제 옵션 없이 제거한다. 작업 트리 목록을 다시 확인하고 통합한 커밋을 기록한다. 브랜치 삭제는 팀에서 따로 결정한다.

## 아직 결정할 계약 항목

- 접수와 심사 기록 조회에 적용할 요청 키의 범위, 정확한 JSON 필드, 권한 확인 방식, 오류 코드.
- API에서 공개할 그래프 상태 필드와 진행 상황, 확정된 판정, 확인되지 않은 발행의 표현 방식.
- 보류 건을 별도 Notion 카드로 만들지 여부. 현재 프로젝트 계획은 PostgreSQL에 보류 상태를 저장한다.
- 외부 도구의 정확한 버전과 권한. 테스트용 Notion에서 발행 키로 페이지를 안정적으로 찾을 수 있는지도 확인한다.

실제 외부 서비스 호출과 서버 재시작 뒤 실제 그래프가 재개되는 동작은 시험 결과가 더 필요하다.

## 모의 서버와 로컬 검사

`backend/`에서 `npm ci && npm test`를 실행한다. 이 명령은 TypeScript를 빌드하고 그래프와 서버 테스트를 모두 실행한다. 서버 테스트는 루프백 포트에서 Fastify를 시작하고 루트 권한이 없는 사용자로 임시 디렉터리에서 네이티브 PostgreSQL 17 인스턴스를 실행한다. 이 방식의 실행을 지원하는 테스트 환경이 필요하다. 각 실행에서 테스트용 `screening_test` 데이터베이스를 만들고 종료 후 인스턴스를 정리한다. 공통 예시도 확인하려면 `HR_HTTP_FIXTURE`와 `HR_RUNNER_FIXTURE`를 각각 `http.v1.json`과 `graph-runner.v1.json`의 경로로 설정하고 `npm test`를 다시 실행한다. HTTP 응답은 잠정 계약 예시 중 구현된 사례를 기준으로 정확히 대조한다. 실행기 예시는 완료 상태와 질문 3개 계약을 검증한다.

이미 만들어 둔 별도의 테스트 데이터베이스로 모의 API를 시작하려면 `.env.example`의 변수를 설정하고 `npm start`를 실행한다. 서버는 루프백 주소로 지정한 `DATABASE_URL`을 요구하며, 데이터베이스 이름은 `_test`로 끝나야 한다. `HR_SYNTHETIC_TOKEN`은 16진수 문자 32개 이상이어야 한다. 토큰은 `Authorization: Bearer <token>`으로 보낸다. API는 `127.0.0.1`에서만 요청을 받고 시작할 때 테스트용 작업 테이블을 만든다.

모의 서버는 잠정 예시의 요청 본문 필드와 오류 응답 형식을 사용한다. 같은 요청을 반복해도 작업이 중복 생성되지 않는 범위는 인증된 테스트 사용자 단위다. 예시 권한 어댑터, 요청 키의 위치, 403과 404의 구분은 운영 계약에서 더 결정해야 한다. 서버 프로세스는 합성 의존성을 주입한 실제 그래프를 실행한다. POST가 저장한 작업의 PostgreSQL 행 잠금이 유지되는 동안 다른 워커는 해당 작업을 가져갈 수 없다. 작업 잠금에 쓰는 연결이 끊기면 PostgreSQL이 행 잠금을 해제하므로 다른 워커가 저장된 체크포인트부터 재개할 수 있다. 원래 워커는 연결 손실을 감지한 뒤 새 체크포인트 읽기·쓰기를 `ClaimLostError`로 차단한다. 별도 연결로 이미 보낸 체크포인트 쓰기나 이미 보낸 외부 요청은 잠금 해제 뒤에도 완료될 수 있다. 실행 시간이 초과되어도 작업 연결이 살아 있으면 이미 요청한 체크포인트 작업이 끝날 때까지 기다린 뒤 잠금을 해제한다. 체크포인트 저장소의 일시 오류는 심사 실패로 확정하지 않고 `checkpoint_failures`·`retry_after`로 간격을 늘리며 재시도하며(기본 5회, 1초부터 2배, 최대 5분), 한도를 넘거나 그래프 자체가 실패하면 `execution_failed`로 끝낸다 (`migrations/005_screening_checkpoint_retry.sql`). 이전 구현에서는 연결이 살아 있는 워커를 시간 기준으로 회수하지 않았다. 현재 동작은 아래 External synthetic trial 절의 실행 시간 제한을 참고한다.

### 합성 심사 실행의 Langfuse 추적

테스트용 PostgreSQL과 모의 서버 설정을 준비한 상태에서 `HR_LANGFUSE_TRACING=1`, `LANGFUSE_BASE_URL`, `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`를 서버 프로세스에 전달한다. [설정 예시](.env.example)의 기본값은 추적 끔이다. Cloud를 사용할 때는 프로젝트의 리전에 맞는 HTTPS 주소를 쓴다.

`POST /v1/candidate/screen`으로 새 합성 심사를 접수하고 `GET /v1/candidate/{thread_id}/dossier`가 `completed`를 반환하면 서버를 정상 종료한다. 종료 과정에서 전송 대기 중인 추적을 내보낸다. Langfuse에서 환경 `hr-synthetic`과 이름 `run-synthetic-screening`으로 찾아 실행 시간과 결과 코드를 확인한다.

이 기록은 **합성 그래프 실행과 결과 저장**을 포함하며, 저장 로그에 같은 `traceId`가 붙는다. 이 연결은 로컬 OTLP 수신기에서 확인했다. 문서 ID, 이력서·질문 본문, 사용자 식별자, 원본 오류 메시지는 수집하지 않는다. 접수와 조회 결과는 PostgreSQL에서 확인한다. 실제 LangGraph·모델 단계 검증은 [로드맵의 Langfuse 실습](../ROADMAP.md#step-4a-6)에서 이어간다.


### 합성 통합 재현

- 완료는 `role: backend_developer`, 보류는 `role: synthetic_hold`를 접수한다. 같은 `thread_id`로 결과를 조회한다. 그래프의 모의 카드 발행은 API의 `publication.status: not_requested`로 표시된다.
- 실제 로컬 처우 서버를 쓰려면 `mcp/`에서 `npm ci && npm run build && npm start`를 실행하고 Fastify에 `HR_COMPENSATION_MCP_URL=http://127.0.0.1:3100/mcp`를 전달한다. `backend`와 `backend_developer`는 같은 처우 정책을 읽는다. 직급 `mid`는 합성 실습용 값이다.
- 저장 처리나 작업자 연결이 실패하면 결과가 저장되지 않은 행은 다시 선택할 수 있다. 실행 자체가 실패하고 실패 결과가 저장되면 다음 폴링에서 재실행하지 않는다.
- Archify 엄격 검사 경고 3건(`buildApp` 복잡도, `adapters → server → adapters` 모듈 순환, 프롬프트 모듈 간접 의존 집중)을 해결해 검사가 통과한다(경고 0건, 정보성 항목만 남음).
  - 순환 해소: 완료·보류·카드 계약을 `src/server/contracts.ts`, `src/server/approval-contracts.ts`, `src/adapters/card-publisher.ts`에서 `src/contracts/`(`screening.ts`, `approval.ts`, `card-publisher.ts`)로 옮기고 `src/contracts/index.ts` 하나로 가져온다. `persistence`가 `adapters`를 거치지 않게 되면서 프롬프트 모듈 집중 경고도 사라졌다.
  - 복잡도: `buildApp`은 오류 처리·접수·조회·승인 라우트를 각각 등록 함수로 나눠 호출만 한다. 응답 코드와 문구는 그대로다.
  - 기준 파일(`backend/analysis-baseline.json`)은 변경하지 않았다. 사라진 기준 항목 정리는 kssk3가 기준 파일을 다시 만들 때 함께 반영한다.

## External synthetic trial

The loopback server keeps its existing synthetic mode by default. With
`HR_EXTERNAL_TRIAL=1`, it accepts only the configured synthetic Drive file.
The trial uses Node 22.13 or newer, the existing local PostgreSQL test database
guard, and the settings listed in [the environment template](.env.example).

- Drive reads the explicitly listed PDF using a read-only test service account.
  The parser keeps the PDF page and original text as evidence. It accepts text
  PDFs up to 2 MiB and 10 pages and does not run OCR. An explicit `희망 연봉:`
  line is retained for the existing KRW salary parser. If the local compensation
  MCP is absent, the trial records the policy result as unknown.
- Langfuse resolves the production-labelled `screen-tech` and `screen-hr`
  text prompts, then renders their pinned versions for each draft. OpenAI uses
  structured outputs for the draft and cross-review. Server tracing exports
  a separate `run-external-trial` span containing only mode and outcome code.
- The server saves the result before contacting Notion. A separate delivery
  worker uses the stored request key to recover from lost create responses.
  Once creation is claimed, a failed or inconclusive response permits lookup
  only. If the page cannot be found, publication remains pending for manual
  reconciliation. The trial administrator token is separate from the intake
  token. It authorizes approvals only for trial dossiers.
- The screening worker applies a 90-second attempt deadline. It cancels the
  graph's storage access, waits for dispatched checkpoint operations, and
  schedules a retry using the existing attempt budget. PostgreSQL also enforces
  a 120-second idle-in-transaction limit on the job connection. Returning from
  an in-flight external operation cannot restore an expired claim.

### Check trial configuration before starting

From `backend/`, build and then check the settings supplied in the command's
environment. Use the trial settings in the environment template, including
`HR_EXTERNAL_TRIAL=1`. The command does not load environment files.

```sh
npm run build
npm run check:trial
```

Exit status 0 confirms configuration format only. The check does not open the
Google credential file, connect to PostgreSQL or a provider, bind a port, or
start tracing or workers. File existence, live connectivity and permissions
still require separate checks.

Exit status 1 lists the missing or invalid setting names without their values.
Correct those settings and rerun the same command. Use different tokens for
intake and administrator approval, and different Notion data sources for
approval and final cards. The default synthetic server can still start with
only its own settings.

### Reconcile an unconfirmed Notion card

After migration `007_trial_card_claim_age.sql`, use an authorized read-only
connection to the trial database to find approval and final card claims that
have been unconfirmed for at least five minutes or whose claim time is
unknown. Adjust the five-minute threshold for the operator check as needed.

```sql
SELECT thread_id, card_kind, claimed_at, statement_timestamp() - claimed_at AS claim_age
FROM trial_card_claims_pending
WHERE claimed_at IS NULL OR claimed_at <= statement_timestamp() - interval '5 minutes'
ORDER BY claimed_at NULLS FIRST, thread_id, card_kind;
```

PostgreSQL records each new claim's timestamp in the update that acquires
the claim. Lookup attempts leave it intact. For older claims, a NULL timestamp
and age mean the original claim time is unknown. Confirmed cards leave the view.

1. Open the matching dossier with the trial intake identity. Use
   `adminReview.requestKey` for an approval card or `publication.key` for a final
   card. Check the exact `Request Key` in the corresponding configured trial
   Notion data source.
2. If a single active page matches, let the existing delivery worker confirm it
   on its next successful lookup and check for `published` on the dossier.
   The publisher verifies the data source and key before recording a reference.
3. If no page is visible, a query is inconclusive, or multiple pages match,
   keep the claim pending and record the incident for trial operators. A stop
   just after claiming and an accepted create with a lost response can look
   identical. Age alone cannot distinguish them. Do not clear the claim,
   create a replacement, or patch the stored page reference manually.

### Single-worker trial operation

Run one trial server and screening worker at a time. On a deadline with the
job connection still healthy, the worker fences new checkpoint access and
drains already-dispatched checkpoint operations before releasing the lock
and scheduling a retry. A lost PostgreSQL job connection releases the row
lock immediately. Already-dispatched calls on separate connections can
finish after that release, and another live worker could start in that
window. After a known connection loss, let the failed worker stop and drain
before starting a replacement worker. A provider request already sent can
still finish. The separate Notion claim remains in lookup-only recovery.

Run the synthetic provider integration from `backend/` after building:

```sh
node --test --test-name-pattern='external trial|timed-out graph' test/server/tracing.test.mjs
```

These tests use actual Fastify, PDF parsing, graph checkpoints and PostgreSQL.
Local HTTP stand-ins respond as OAuth, Drive, OpenAI, Langfuse and Notion,
including an intentionally lost Notion create response. The fixture does
not establish authentication or publication in a real provider account.
