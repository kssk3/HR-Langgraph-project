// F6 화면 그리기. 시안 A(단계로 따라가기) + 단계 위 결론 한 문장.
// 순수 함수: Screen을 받아 HTML 문자열을 돌려준다. 서버에서 온 글자는 모두 esc()를 거친다.
import type { ApiError, Dossier, PeerRound, Review } from './api.ts';
import {
  changeLabel,
  isTransient,
  kindLabel,
  phaseOf,
  primaryActionOf,
  recLabel,
  stepsOf,
  verdictOf,
  type Action,
  type Phase,
  type Screen,
  type StepView,
} from './screening.ts';

export function esc(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
}

function chip(p: Phase): string {
  return `<span class="chip chip-${p.tone}"><span aria-hidden="true">${p.mark}</span> ${esc(p.text)}</span>`;
}

const DONE_CHIP = chip({ tone: 'done', mark: '✓', text: '끝남' });
const TODO_CHIP = chip({ tone: 'idle', mark: '○', text: '대기' });

function progressLine(text: string, halted: boolean): string {
  if (halted) return `<p class="muted">${esc(text)}</p>`;
  return `<p class="live"><span class="spinner" aria-hidden="true"></span>${esc(text)}</p>`;
}

// 채운 버튼은 primaryActionOf가 고른 하나뿐이다. 같은 자리의 다른 행동은 테두리 버튼으로 그린다.
function actionButton(action: Action, primary: boolean): string {
  const cls = primary ? 'btn btn-primary' : 'btn btn-secondary';
  switch (action.kind) {
    case 'open-approval':
    case 'open-result':
      return `<a class="${cls}" href="${esc(action.href)}" target="_blank" rel="noopener noreferrer" data-act="${action.kind}">${esc(action.label)}<span class="sr-only"> (새 창)</span></a>`;
    case 'submit':
      return `<button type="submit" class="${cls}" data-act="submit">${esc(action.label)}</button>`;
    case 'recheck':
      return `<button type="button" class="${cls}" data-act="recheck">${esc(action.label)}</button>`;
    case 'retry-now':
      return `<button type="button" class="${cls}" data-act="retry">${esc(action.label)}</button>`;
    case 'restart':
      return `<button type="button" class="${cls}" data-act="restart">${esc(action.label)}</button>`;
  }
}

const actions = (inner: string): string => `<div class="actions">${inner}</div>`;

function reviewCell(title: string, r: Review & { change?: string }): string {
  const who = r.change === undefined ? title : `${title} · ${changeLabel(r.change)}`;
  return `<div class="cell"><span class="who">${esc(who)}</span><b>${esc(recLabel(r.recommendation))}</b><span class="reason">${esc(r.reason)}</span></div>`;
}

function roundsHtml(rounds: PeerRound[]): string {
  if (rounds.length === 0) return '<p class="muted">아직 끝난 라운드가 없습니다.</p>';
  return `<ol class="rounds">${rounds
    .map(
      (p, i) => `<li class="round"><span class="round-n">라운드 ${i + 1}</span>${reviewCell('기술 심사', p.techReview)}${reviewCell('HR 심사', p.hrReview)}</li>`,
    )
    .join('')}</ol>`;
}

function conflictsHtml(d: Dossier): string {
  if (d.conflictReasons.length === 0) return '';
  return `<ul class="conflicts" aria-label="이견">${d.conflictReasons
    .map((c) => {
      const state = c.resolved ? chip({ tone: 'done', mark: '✓', text: '해결됨' }) : chip({ tone: 'action', mark: '!', text: '남은 이견' });
      const resolution = c.resolution ? `<span class="muted">${esc(c.resolution)}</span>` : '';
      return `<li>${state}<span>${esc(c.reason)}</span>${resolution}</li>`;
    })
    .join('')}</ul>`;
}

function finalReviewsHtml(d: Dossier): string {
  const cells = [d.techReview ? reviewCell('최종 기술 의견', d.techReview) : '', d.hrReview ? reviewCell('최종 HR 의견', d.hrReview) : ''].join('');
  return cells ? `<div class="round final">${cells}</div>` : '';
}

interface StepParts {
  panel?: string;
  details?: { key: string; label: string; body: string };
}

function stepParts(step: StepView, d: Dossier, primary: Action | null, halted: boolean): StepParts {
  const isPrimary = (kind: Action['kind']): boolean => primary?.kind === kind;
  const open = d.conflictReasons.filter((c) => !c.resolved);
  switch (step.n) {
    case 1:
      return step.state === 'current' ? { panel: progressLine(halted ? '마지막 확인 때 심사 대기 중' : '차례를 기다리는 중 · 자동으로 다시 확인합니다', halted) } : {};
    case 2:
      if (step.state === 'current') {
        const status = d.peerRounds.length > 0 ? `라운드 ${d.peerRounds.length} 진행 중` : '심사 진행 중';
        return {
          panel:
            progressLine(halted ? `마지막 확인 때 ${status}` : status, halted) +
            open.map((c) => `<p class="muted">이견: ${esc(c.reason)}</p>`).join('') +
            roundsHtml(d.peerRounds),
        };
      }
      if (step.state === 'error') {
        const err = d.error;
        return {
          panel:
            `<p><b>${esc(err?.message ?? '심사가 실패했습니다.')}</b>${err ? ` <span class="mono muted">(${esc(err.code)})</span>` : ''}</p>` +
            '<p class="muted">파일과 직무는 그대로 두고 새 요청 키로 다시 심사할 수 있습니다.</p>' +
            (primary && isPrimary('restart') ? actions(actionButton(primary, true)) : ''),
        };
      }
      if (step.state === 'done') {
        return { details: { key: 'step-2', label: '라운드별 의견 보기', body: roundsHtml(d.peerRounds) + finalReviewsHtml(d) + conflictsHtml(d) } };
      }
      return {};
    case 3: {
      if (step.state === 'current') {
        const a = d.adminReview;
        if (a && a.status === 'pending_approval') {
          const button = primary && isPrimary('open-approval') ? actions(actionButton(primary, true)) : '<p class="muted">승인 카드 주소가 아직 없습니다.</p>';
          const checks = a.checks.length
            ? `<details data-key="checks"><summary>관리자가 정할 것 ${a.checks.length}가지</summary><ul class="checks">${a.checks.map((c) => `<li>${esc(c.question)}</li>`).join('')}</ul></details>`
            : '';
          return { panel: `<p><b>${esc(a.reason)}</b></p>${button}${progressLine(halted ? '마지막 확인 때 관리자 결정 대기 중' : '결정을 기다리는 중 · 승인되면 이 단계가 자동으로 바뀝니다', halted)}${checks}` };
        }
        return { panel: `${conflictsHtml(d)}${progressLine(halted ? '마지막 확인 때 사람의 검토 대기 중' : '사람의 검토를 기다리는 중 · 자동으로 다시 확인합니다', halted)}` };
      }
      if (step.state === 'error') return { panel: '<p><b>서버가 결론 없이 완료 상태를 보냈습니다.</b></p>' };
      if (step.state === 'done' && d.finalDecision) {
        const approved = d.adminReview?.status === 'approved';
        const resolutions = d.conflictReasons.filter((c) => c.resolution).map((c) => `<p>${esc(c.resolution)}</p>`).join('');
        const reason = d.finalDecision.reason ? `<p>${esc(d.finalDecision.reason)}</p>` : '';
        const body = (approved ? reason : resolutions || reason) || '<p class="muted">추가 설명이 없습니다.</p>';
        return { details: { key: 'step-3', label: approved ? '관리자 결정 내용' : '합의 내용', body } };
      }
      return {};
    }
    case 4: {
      const pub = d.publication;
      if (step.state === 'current') {
        const text = halted ? '마지막 확인 때 Notion 발행 여부 미확인' : 'Notion 페이지가 만들어졌는지 확인하는 중';
        const key = pub.key ? `<p class="muted">같은 발행 키로 한 번만 만듭니다 · <span class="mono">${esc(pub.key)}</span></p>` : '';
        return { panel: progressLine(text, halted) + key };
      }
      if (step.state === 'done' && pub.status === 'not_requested') {
        return { panel: '<p class="muted">이 심사는 Notion 발행을 요청하지 않아 결과 링크가 없습니다.</p>' };
      }
      if (step.state === 'done') {
        return {
          panel:
            primary && isPrimary('open-result')
              ? actions(actionButton(primary, true))
              : '<p class="muted">결과 주소 형식이 올바르지 않아 링크를 만들지 않았습니다.</p>',
        };
      }
      if (step.state === 'error') {
        const code = pub.error ? ` <span class="mono muted">(${esc(pub.error.code)})</span>` : '';
        return {
          panel:
            `<p><b>결론은 나왔지만 Notion 페이지를 만들지 못했습니다.</b>${code}</p>` +
            '<p class="muted">심사 결과는 이 화면에 남아 있습니다.</p>' +
            (primary && isPrimary('recheck') ? actions(actionButton(primary, true)) : ''),
        };
      }
      return {};
    }
  }
}

function stepChip(step: StepView, d: Dossier, halted: boolean): string {
  if (step.state === 'done') return DONE_CHIP;
  if (step.state === 'todo') return TODO_CHIP;
  return chip(phaseOf(d, halted));
}

function stepsHtml(d: Dossier, primary: Action | null, halted: boolean): string {
  const items = stepsOf(d).map((step) => {
    const parts = stepParts(step, d, primary, halted);
    const note = step.note ? `<span class="note">${esc(step.note)}</span>` : '';
    const name = `${step.n}. ${esc(step.title)}`;
    const status = stepChip(step, d, halted);
    const title = `<h3>${name}</h3>${status}${note}`;
    const current = step.state === 'current' || step.state === 'error' ? ' aria-current="step"' : '';
    let body: string;
    if (step.state === 'done' && parts.details && !parts.panel) {
      // 끝난 단계는 제목 한 줄로 접는다. 펼치면 내용이 나온다(F5 휴대폰 보완).
      // 펼침 단추(summary) 안에는 제목 요소를 넣지 않는다: 단추 안 제목은 제목 이동에서 빠진다(검토 지적 3).
      const row = `<span class="step-name">${name}</span>${status}${note}`;
      body = `<details class="fold" data-key="${parts.details.key}"><summary class="step-title">${row}<span class="sr-only">${esc(parts.details.label)}</span></summary><div class="fold-body">${parts.details.body}</div></details>`;
    } else {
      body =
        `<div class="step-title">${title}</div>` +
        (parts.panel ? `<div class="step-panel">${parts.panel}</div>` : '') +
        (parts.details ? `<details data-key="${parts.details.key}"><summary>${esc(parts.details.label)}</summary>${parts.details.body}</details>` : '');
    }
    const num = step.state === 'done' ? '✓' : String(step.n);
    return `<li class="step ${step.state}" data-group data-step="${step.n}"${current}><span class="num" aria-hidden="true">${num}</span><div class="step-body">${body}</div></li>`;
  });
  return `<ol class="steps" data-steps aria-label="진행 단계">${items.join('')}</ol>`;
}

function extrasHtml(d: Dossier): string {
  const parts: string[] = [];
  if (d.resumeFacts.length) {
    parts.push(
      `<details data-key="evidence"><summary>근거 ${d.resumeFacts.length}건</summary>${d.resumeFacts
        .map((f) => `<div class="ev">${chip({ tone: 'idle', mark: '○', text: kindLabel(f.kind) })}<span>${esc(f.statement)}</span><span class="mono muted">${esc(f.id)}</span></div>`)
        .join('')}</details>`,
    );
  }
  if (d.interviewQuestions.length) {
    parts.push(
      `<details data-key="questions"><summary>면접 질문 ${d.interviewQuestions.length}개</summary>${d.interviewQuestions
        .map((q) => `<div class="ev">${esc(q.text)}</div>`)
        .join('')}</details>`,
    );
  }
  return parts.length ? `<section class="more" data-group aria-label="자세히">${parts.join('')}</section>` : '';
}

function headerHtml(newButton: boolean): string {
  const btn = newButton ? '<button type="button" class="btn btn-secondary" data-act="restart">새 심사</button>' : '';
  return `<header class="head" data-group><div class="head-row"><h1>이력서 심사</h1>${btn}</div><p class="muted">합성 데이터로 한 건을 보내고 결과까지 따라갑니다.</p></header>`;
}

function formHtml(screen: Extract<Screen, { kind: 'form' }>): string {
  const { draft, error, submitting } = screen;
  const conflict = error?.kind === 'conflict';
  const keyHelp = conflict
    ? `<span class="err" id="f-key-err">${esc(error.message)} 새 키를 넣으면 새 심사로 접수됩니다.</span>`
    : '<span class="hint" id="f-key-hint">같은 키로 다시 보내도 심사가 두 번 생기지 않습니다.</span>';
  const keyAttrs = conflict ? 'aria-invalid="true" aria-describedby="f-key-err"' : 'aria-describedby="f-key-hint"';
  const alert = error && !conflict ? `<p class="form-alert" role="alert"><b>${esc(error.message)}</b>${formAlertHint(error)}</p>` : '';
  const primary = primaryActionOf(screen);
  const button = primary ? actionButton(primary, true).replace('data-act="submit"', `data-act="submit"${submitting ? ' aria-disabled="true"' : ''}`) : '';
  return `<form class="card form" data-group data-form novalidate aria-busy="${submitting}">
<h2>심사 요청</h2>
<div class="field"><label for="f-file">Drive 파일 ID</label><input id="f-file" name="drive_file_id" autocomplete="off" spellcheck="false" placeholder="synthetic-drive-resume-01" value="${esc(draft.drive_file_id)}" /></div>
<div class="field"><label for="f-role">직무</label><input id="f-role" name="role" autocomplete="off" spellcheck="false" value="${esc(draft.role)}" /></div>
<div class="field"><label for="f-key">요청 키</label><input id="f-key" name="idempotency_key" autocomplete="off" spellcheck="false" value="${esc(draft.idempotency_key)}" ${keyAttrs} />${keyHelp}</div>
${alert}${actions(button)}
</form>`;
}

function formAlertHint(error: ApiError): string {
  if (isTransient(error)) return ' <span>입력은 그대로 두었습니다. 잠시 뒤 다시 보내 주세요.</span>';
  return '';
}

function requestHtml(screen: Extract<Screen, { kind: 'track' }>): string {
  const r = screen.request;
  const pairs = [
    r ? `<div class="pair"><dt>파일</dt><dd class="mono">${esc(r.drive_file_id)}</dd></div>` : '',
    r ? `<div class="pair"><dt>직무</dt><dd>${esc(r.role)}</dd></div>` : '',
    `<div class="pair"><dt>접수 번호</dt><dd class="mono">${esc(screen.threadId)}</dd></div>`,
  ].join('');
  return `<section class="card req" data-group aria-label="요청한 심사"><dl>${pairs}</dl></section>`;
}

function blockedHint(error: ApiError): string {
  switch (error.kind) {
    case 'forbidden':
      return '요청한 사람만 결과를 볼 수 있습니다.';
    case 'not_found':
      return '접수 번호를 확인하거나 새로 심사를 보내 주세요.';
    default:
      return `<span class="mono">${esc(error.message)}</span>`;
  }
}

export function renderApp(screen: Screen): string {
  if (screen.kind === 'form') return headerHtml(false) + formHtml(screen);

  const primary = primaryActionOf(screen);
  const verdict = verdictOf(screen);
  const { dossier: d, problem, halted } = screen;
  const blocked = problem !== null && !isTransient(problem);
  let html = headerHtml(primary?.kind !== 'restart');
  // 알림(aria-live)과 '마지막 확인' 시각은 다시 그리는 영역 밖에서 app.ts가 따로 갱신한다(검토 지적 1).
  // 여기 시각을 넣으면 조회 때마다 화면 전체가 바뀌어 초점·읽기 위치가 사라진다.
  const checked = `<p class="checked muted" data-checked>${screen.checkedAt ? `마지막 확인 ${esc(screen.checkedAt)}` : ''}</p>`;
  html += `<section class="card verdict tone-${verdict.phase.tone}" data-verdict data-group aria-label="지금 결론">${chip(verdict.phase)}<h2 id="verdict-title" tabindex="-1">${esc(verdict.sentence)}</h2>${checked}</section>`;

  if (blocked) {
    html += `<section class="notice" data-group><p>${blockedHint(problem)}</p>${primary ? actions(actionButton(primary, true)) : ''}</section>`;
    return html + requestHtml(screen);
  }

  if (problem || halted) {
    const error = problem ? `서버 응답을 받지 못했습니다 (${esc(problem.message)}). ` : '';
    const next = halted ? '자동 확인을 멈췄습니다. 필요하면 지금 다시 확인하세요.' : '자동으로 다시 확인합니다.';
    const button = primary?.kind === 'retry-now' ? actionButton(primary, true) : actionButton({ kind: 'retry-now', label: '지금 다시 확인' }, false);
    html += `<section class="warn" data-group><p>${error}${next}</p>${actions(button)}</section>`;
  }

  html += requestHtml(screen);
  if (d) html += stepsHtml(d, primary, halted) + extrasHtml(d);
  else if (!halted) html += `<div class="skeleton-block" data-group aria-hidden="true"><div class="skeleton"></div><div class="skeleton"></div></div>`;
  return html;
}

