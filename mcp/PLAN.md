# 처우 MCP 서버 계획

- 버전 1 · 2026-12-09 · 상태: 가상 정책을 사용하는 로컬 구현과 검증
- 담당: **Earth** (초안 작성: Mars)
- 읽은 문서: [프로젝트 계획](../docs/PLAN.md) 3·5·7절, [인계](../docs/handoff.md) 1·2절, [공통 계약·평가 범위](../docs/scope-hr-langgraph.md), [통합 계획](../docs/INTEGRATION_PLAN.md)

## 1. 범위

| 구분 | 내용 |
| --- | --- |
| 하는 일 | TypeScript Streamable HTTP MCP 서버, `check_compensation_band` 도구 하나, 가상 연봉 밴드와 정책 버전 데이터, 테스트 클라이언트 |
| 하지 않는 일 | 그래프에서 언제 호출할지(kssk3), 서버의 MCP 클라이언트 어댑터(서버 담당), 실제 회사 처우 정책 |
| 편집 경로 | `mcp/` 만 |
| 독립성 | 자체 `package.json`·잠금 파일·빌드·테스트. 다른 폴더 import 금지 |
| SDK | 공식 TypeScript SDK v2 `@modelcontextprotocol/server`(서버), `@modelcontextprotocol/client`(테스트) — [프로젝트 계획 3절](../docs/PLAN.md) |

## 2. 도구 계약 `check_compensation_band`

**입력**

| 필드 | 필수 | 설명 |
| --- | --- | --- |
| `role` | ✓ | 직무 ID (첫 구현: 백엔드 개발자 하나) |
| `level` 또는 `verifiedYears` | 둘 중 하나 | 직급, 또는 서류 검증팀이 확인한 연차 |
| `amount` | — | 희망 금액. 없으면 `unknown` |
| `currency` | ✓ | 예: `KRW` |
| `period` | ✓ | `annual` 또는 `monthly` |
| `policyVersion` | — | 심사 시작 때 고정한 정책 버전. 없으면 현재 버전 |

**출력**

| 필드 | 설명 |
| --- | --- |
| `result` | `within_band` · `above_band` · `below_band` · `unknown` 중 하나 |
| `band` | 적용한 하한·상한 (정책을 찾았을 때) |
| `ruleId`, `policyVersion` | 정책을 찾았을 때 반드시 붙임 |
| `reason` | `unknown`일 때 원인: `amount_missing` · `policy_unavailable` · `level_unresolved` |

- 상한과 **같은** 금액은 `within_band`입니다.
- 누락이나 조회 실패에 임의 금액 또는 `above_band`를 붙이지 않습니다.
- 정확한 JSON 예시는 문서 담당이 `docs/`에 확정하고, 이 서버는 그 예시와 같아야 합니다.

## 3. 테스트용 가상 밴드 데이터

- `mcp/data/policies/<version>.json` 형태로 버전마다 파일을 둡니다.
- 예: `v1` 상한 6,000만 원, `v2` 상한 6,500만 원 ([프로젝트 계획 7절](../docs/PLAN.md)의 버전 고정 시험용). 실제 금액은 문서 담당과 맞춥니다.
- `v1`에는 "직급 협의 허용" 조항을 둡니다(재확인 뒤 합의 사례용).

## 4. 단계와 완료 확인

| 단계 | 산출물 | 완료 확인 |
| --- | --- | --- |
| M1. 계획서 | 이 문서 | kssk3 승인, 담당자 지정 |
| M2. 실행 환경 | `package.json`, 잠금 파일, `tsconfig.json`(strict), `.env.example`(`PORT`) | `npm ci && npm run build` 통과 |
| M3. 도구 구현 | 입력 검사, 정책 파일 조회, 범위 판정 | 단위 테스트 통과 |
| M4. 테스트 클라이언트 | `test/` — 실제 Streamable HTTP로 접속 | 아래 6가지를 자동 테스트로 확인 |

**M4에서 확인할 6가지**
1. 도구 목록에 `check_compensation_band`가 있고 입력 스키마가 계약과 같음
2. 상한과 같은 금액 → `within_band` + `ruleId`·`policyVersion`
3. 상한 초과 → `above_band`
4. 금액 누락 → `unknown` + `amount_missing`
5. 없는 정책 버전 → `unknown` + `policy_unavailable`
6. `v1` 고정 심사는 `v2`가 추가돼도 `v1` 상한으로 판정

## 5. 다음 담당에게 넘길 결과

- 서버 담당: 접속 URL·포트, 협상된 프로토콜 버전, 도구 이름, 입력·출력 예시
- kssk3: 성공·실패 사례별 입력과 출력 (그래프 학습용 고정 응답으로 사용 가능)

## 6. 브랜치

- 작업 브랜치: `feat/mcp-compensation` (main의 공통 문서 커밋에서 분기)
- 병렬 작업 시 worktree: `../hr-wt/feat-mcp`

## 7. 로컬 실행

```sh
npm ci
npm run build
npm test
PORT=3100 npm start
```

접속 주소는 `http://127.0.0.1:3100/mcp`입니다. `MCP_CONTRACT_FIXTURE`에 공통 예시 JSON의 경로를 지정하고 `npm test`를 실행하면, 모듈 자체 테스트에 더해 해당 예시의 입력과 응답을 실제 MCP 호출로 대조합니다.

연봉·KRW·백엔드 중급 규칙만 가상 정책에 포함됩니다. `band.min`과 `band.max`는 합성 예시의 형식입니다. 검증 연차를 직급으로 바꾸는 기준, 환율, 월급을 연봉으로 바꾸는 기준과 최종 응답 형식은 결정이 필요합니다.
