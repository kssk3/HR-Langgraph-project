# 브랜치·worktree·통합 계획

- 버전 1 · 2026-12-09 · 상태: 계획(승인 대기)
- 담당: Mars (통합 QA). 원본 작업 폴더의 브랜치·인덱스·이력은 통합 작업 중 건드리지 않습니다.

## 1. 기준점

공통 문서(`docs/`, 각 모듈 `PLAN.md`)는 **main에서 먼저 작성·커밋**하고, 그 커밋에서 담당 브랜치를 나눕니다.

```
main ─ (공통 문서 커밋) ─┬─ feat/backend-graph      kssk3 · backend/ 그래프·프롬프트 경로
                         ├─ feat/backend-server     Earth · backend/ 서버·연동 경로
                         ├─ feat/frontend           Mars  · frontend/
                         ├─ feat/mcp-compensation   처우 MCP 담당 · mcp/
                         └─ docs/scope-evaluation   Scope Writer · docs/ 예시·채점표
                                      ↓
                         integration/<YYYYMMDD> 에서 병합 검증 → main 반영(요청 시 PR)
```

## 2. 충돌 예방 규칙

- 각 브랜치는 자기 경로만 수정합니다. `backend/`는 그래프 경로와 서버 경로를 [서버 계획](../backend/SERVER_PLAN.md)대로 나누고, `package.json`·잠금 파일 수정자는 한 명으로 정합니다.
- `docs/` 예시는 문서 담당만 수정합니다. 다른 담당은 변경을 요청합니다.
- 루트 `README.md`, `.gitignore`는 통합 브랜치에서만 수정합니다.
- 병렬 작업 worktree 위치: 저장소 바깥 `../hr-wt/<브랜치명>`.

## 3. 통합 절차

1. **브랜치별 확인** · 각 담당이 자기 폴더에서 `npm ci && npm run build && npm test` 결과를 제출합니다.
2. **경로 검사** · `git diff --name-only main...<branch>`로 남의 경로를 수정한 커밋이 없는지 확인합니다.
3. **충돌 미리보기** · `git merge-tree --write-tree <integration-tip> <branch>`로 실제 병합 전에 충돌 파일을 확인합니다.
4. **병합** · 별도 worktree의 `integration/<YYYYMMDD>`에서 docs → mcp → backend-server → backend-graph → frontend 순으로 병합합니다. 각 병합 뒤 3번을 다음 브랜치에 대해 다시 실행합니다.
5. **통합 검사** · 세 모듈 각각 설치·빌드·테스트 / `docs/` 예시 ↔ 서버 응답 ↔ 프런트 파서 계약 검사 / 모의 실행기로 즉시 합의·재심의 후 합의·`needs_review` 시나리오. 실제 모델·외부 서비스 호출은 하지 않습니다.
6. **기록** · `docs/integration/<YYYYMMDD>.md`에 병합 순서, 커밋 SHA, 명령과 결과, 미검증 항목을 남깁니다.
7. **실패 시** · 원인 모듈의 브랜치에서 담당자가 고치고 4번부터 다시 합니다. 통합 브랜치에서 남의 코드를 임의로 고치지 않습니다.

## 4. worktree 정리

| 조건 | 확인 명령 |
| --- | --- |
| 브랜치가 통합 브랜치에 병합됨 | `git branch --merged integration/<YYYYMMDD>` |
| 커밋 안 된 변경·추적 안 된 파일 없음 | `git -C <worktree> status --porcelain` 결과가 비어 있음 |

조건을 모두 만족하면 `git worktree remove <경로>` → `git worktree prune` → `git worktree list`로 제거를 확인합니다. `--force`는 쓰지 않고, 변경이 남아 있으면 담당자에게 확인합니다. 원격 브랜치 삭제·push·PR은 사용자 요청이 있을 때만 합니다.

## 5. 결정 필요

- 통합 브랜치 이름과 main 반영 방식(직접 병합 / PR)
- 처우 MCP 담당자 지정
