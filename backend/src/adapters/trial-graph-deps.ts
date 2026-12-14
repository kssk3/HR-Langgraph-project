import type { Deps } from '../graph/deps.js';
import { langfusePromptSource } from '../prompts/langfuse.js';
import { makeLiveReviews } from '../prompts/reviewers.live.js';
import { extractDriveFacts, readDrivePdf } from './drive-pdf.js';

export function trialGraphDeps(
  allowedFileId: string,
  driveToken: () => Promise<string>,
  model: string,
): Deps {
  const source = langfusePromptSource();
  return {
    async extractFacts(fileId) {
      if (fileId !== allowedFileId) throw new Error('Drive file is outside this synthetic trial');
      return extractDriveFacts(fileId, await readDrivePdf(fileId, await driveToken()));
    },
    pinPrompts: source.pin,
    ...makeLiveReviews(source, model),
    async checkBand() { return { result: 'unknown', reason: 'policy_unavailable' }; },
    async recheck() { return []; },
    // The graph prepares a terminal verdict. Only the durable delivery worker calls Notion.
    async publish() { return { url: 'https://trial.invalid/publication-pending' }; },
  };
}
