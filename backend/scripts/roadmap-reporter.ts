import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, lstatSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import ts from 'typescript';
import type { Reporter } from 'vitest/node';

const testFile = 'test/graph/step5.compare.test.ts';
const title = '첫 심사에서 합의하면 두 경로 모두 재심의 없이 발행한다';
const marker = '.hr-roadmap-autoupdate.local.md';
const opening = '<!-- roadmap-auto:first-pass-consensus -->';
const closing = '<!-- /roadmap-auto:first-pass-consensus -->';
// Replacing the approved block must not remove a learner's additions to it.
const expectedRoadmapBlock = 'f9892149680bcd1ea38c421f6c5f041cb5b039668c0d6f47c18b8881acc47f32';
// Fingerprint of the approved exercise assertions, independent of formatting.
const expectedCallback = 'dde3db0d770003dbad438c1adb78e3e9268d828bc564fada7d862fd2c752f745';

const pendingCount = '[프로젝트 계획의 합성 사례 6개](docs/PLAN.md#5-b안-비교-실험) 중 2개가 끝났습니다.';
const pendingRow = '| ⬜ | **첫 심사에서 합의** ← 다음 | 아래 완성 예시 |';
const pendingHeading = '### 첫 심사에서 합의';
const pendingIntro = '아래 **완성 예시를 먼저 읽고**, [비교 테스트 파일](backend/test/graph/step5.compare.test.ts)의 맨 아래에 그대로 손으로 입력한 뒤 실행합니다. 이 파일 상단에 `it`, `expect`, `buildGraph`, `makeFakeDeps`의 import와 `buildIndependent` 함수가 이미 있습니다.';
const pendingRun = '**실행과 완료 기준** · `backend/`에서 `npx vitest run test/graph/step5.compare.test.ts`를 실행합니다. 이 프로젝트에 자동 정리가 등록되어 있으면, 저장한 실습 코드에 위 예시의 검증이 모두 들어 있고 해당 테스트가 통과한 실행에서 예시가 결과와 링크로 바뀝니다. 실패·건너뜀·미작성, 다른 테스트 실행, 복사본과 CI에서는 예시가 보존됩니다. 판단 기준이나 검증 방식이 달라지면 결과를 직접 확인해 문서를 갱신합니다.';

function readLocalFile(path: string) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat?.isFile() || realpathSync(path) !== path) return;
  return { contents: readFileSync(path, 'utf8'), mode: stat.mode & 0o777 };
}

function isExerciseTitle(name: string) {
  return name === title || name === `${title}.`;
}

function callbackHash(text: string) {
  const source = ts.createSourceFile('exercise.ts', text, ts.ScriptTarget.Latest, true);
  const matches = [];
  for (const statement of source.statements) {
    if (!ts.isExpressionStatement(statement) || !ts.isCallExpression(statement.expression)) continue;
    const { expression, arguments: args } = statement.expression;
    const [name, callback] = args;
    if (!ts.isIdentifier(expression) || expression.text !== 'it' || !name ||
        !ts.isStringLiteral(name) || !isExerciseTitle(name.text)) continue;
    matches.push(callback);
  }
  const [callback] = matches;
  if (matches.length !== 1 || !callback || !ts.isArrowFunction(callback) || !ts.isBlock(callback.body)) return;

  // Keep syntax and values while ignoring comments, quote style, and formatting.
  function syntax(node: ts.Node): unknown {
    const children = node.getChildren(source).filter(child =>
      !ts.isJSDoc(child) && child.kind !== ts.SyntaxKind.CommaToken && child.kind !== ts.SyntaxKind.SemicolonToken,
    );
    if (children.length) return [ts.SyntaxKind[node.kind], children.map(syntax)];
    const value = ts.isStringLiteral(node) ? node.text : node.getText(source);
    return [ts.SyntaxKind[node.kind], value];
  }

  return createHash('sha256').update(JSON.stringify(syntax(callback))).digest('hex');
}

function hasExactlyOne(text: string, part: string) {
  const first = text.indexOf(part);
  return first !== -1 && first === text.lastIndexOf(part);
}

function completedRoadmap(roadmap: string, learnerCode: string) {
  const matchParts = [opening, closing, pendingCount, pendingRow, pendingHeading, pendingIntro, pendingRun];
  if (!matchParts.every(part => hasExactlyOne(roadmap, part))) return;
  const first = roadmap.indexOf(opening);
  const last = roadmap.indexOf(closing) + closing.length;
  const block = roadmap.slice(first, last);
  const blockHash = createHash('sha256').update(block).digest('hex');
  if (blockHash !== expectedRoadmapBlock || callbackHash(learnerCode) !== expectedCallback) return;

  return roadmap
    .replace(pendingCount, pendingCount.replace('중 2개', '중 3개'))
    .replace(pendingRow, '| ✅ | **첫 심사에서 합의** | [비교 테스트](backend/test/graph/step5.compare.test.ts) 통과 |')
    .replace(pendingHeading, '### 검증 완료 · 첫 심사에서 합의')
    .replace(pendingIntro, '실습을 완료했습니다. [실제 비교 테스트](backend/test/graph/step5.compare.test.ts)에서 두 경로의 검증문을 다시 볼 수 있습니다.')
    .replace(pendingRun, '**재실행** · `backend/`에서 `npx vitest run test/graph/step5.compare.test.ts`로 같은 검증을 다시 실행할 수 있습니다.')
    .replace(block, '**확인 결과** · 두 경로 모두 `published`, 재심의 0회, 카드 1건, 면접 질문 3개입니다. 독립 평가의 교차 검토 기록은 0건이고, 협업 평가는 한 라운드의 검토 기록 2건을 남깁니다. [협업 그래프](backend/src/graph/build.ts)');
}

export function createRoadmapReporter(): Reporter | undefined {
  const args = process.argv.slice(2);
  if (process.env.CI !== undefined || process.env.GITHUB_ACTIONS === 'true' ||
      args.length !== 2 || args[0] !== 'run' || args[1] !== testFile) return;

  const backendRoot = realpathSync(process.cwd());
  const projectRoot = dirname(backendRoot);
  const enrolled = () => readLocalFile(join(backendRoot, marker))?.contents === `${backendRoot}\n`;
  const roadmapPath = join(projectRoot, 'ROADMAP.md');
  const testPath = join(backendRoot, testFile);
  const warn = () => console.warn('[roadmap] 자동 정리를 저장하지 못했습니다. 기존 실습 예시를 확인하세요.');

  try {
    if (!enrolled()) return;
  } catch {
    warn();
    return;
  }

  let snapshot: { roadmap: string; learnerCode: string; mode: number; next: string } | undefined;
  return {
    onTestRunStart() {
      snapshot = undefined;
      try {
        if (!enrolled()) return;
        const roadmap = readLocalFile(roadmapPath);
        const learner = readLocalFile(testPath);
        if (!roadmap || !learner) return;
        const next = completedRoadmap(roadmap.contents, learner.contents);
        if (next) snapshot = { roadmap: roadmap.contents, learnerCode: learner.contents, mode: roadmap.mode, next };
      } catch {
        warn();
      }
    },
    onTestRunEnd(modules, unhandledErrors, reason) {
      const current = snapshot;
      snapshot = undefined;
      if (!current || reason !== 'passed' || unhandledErrors.length) return;
      const [module] = modules;
      if (modules.length !== 1 || !module || module.moduleId !== testPath || !module.ok()) return;
      const matches = [...module.children.allTests()].filter(test => isExerciseTitle(test.name));
      const [test] = matches;
      if (matches.length !== 1 || !test || test.parent !== module || test.options.fails ||
          test.result().state !== 'passed') return;

      const temp = join(projectRoot, `.ROADMAP-${randomUUID()}.tmp`);
      try {
        writeFileSync(temp, current.next, { flag: 'wx', mode: current.mode });
        chmodSync(temp, current.mode);
        const latest = readLocalFile(roadmapPath);
        if (!enrolled() || readLocalFile(testPath)?.contents !== current.learnerCode ||
            latest?.contents !== current.roadmap || latest.mode !== current.mode) {
          console.warn('[roadmap] 실행 중 실습 파일 또는 로드맵이 바뀌어 자동 정리를 건너뜁니다.');
          return;
        }
        renameSync(temp, roadmapPath);
        console.log('[roadmap] 첫 심사 합의 예시를 확인 결과와 링크로 정리했습니다.');
      } catch {
        warn();
      } finally {
        try {
          rmSync(temp, { force: true });
        } catch {
          warn();
        }
      }
    },
  };
}
