import { z } from 'zod';
import { trialAdmin } from '../contracts/index.js';
import { driveId } from '../adapters/drive-pdf.js';
import { openDriveToken } from '../adapters/drive-token.js';
import { createNotionCardPublisher } from '../adapters/notion-cards.js';
import { trialGraphDeps } from '../adapters/trial-graph-deps.js';
import { bearerIdentity } from './bearer.js';

const trialSchema = z.object({
  HR_TRIAL_DRIVE_FILE_ID: z.string().regex(driveId),
  HR_TRIAL_GOOGLE_CREDENTIALS_FILE: z.string().min(1),
  HR_TRIAL_OPENAI_MODEL: z.string().min(1),
  OPENAI_API_KEY: z.string().min(1),
  HR_TRIAL_NOTION_TOKEN: z.string().min(1),
  HR_TRIAL_NOTION_APPROVAL_DATA_SOURCE: z.string().min(1),
  HR_TRIAL_NOTION_FINAL_DATA_SOURCE: z.string().min(1),
  HR_TRIAL_ADMIN_TOKEN: z.string().regex(/^[a-fA-F0-9]{32,}$/),
});

export async function openTrialConfig(env: NodeJS.ProcessEnv, intakeToken: string) {
  const config = trialSchema.safeParse(env);
  if (!config.success) throw new Error('Required trial configuration is invalid');
  const trial = config.data;
  if (intakeToken === trial.HR_TRIAL_ADMIN_TOKEN) throw new Error('Use separate intake and administrator tokens');
  const publisher = createNotionCardPublisher({
    token: trial.HR_TRIAL_NOTION_TOKEN,
    approvalDataSourceId: trial.HR_TRIAL_NOTION_APPROVAL_DATA_SOURCE,
    finalDataSourceId: trial.HR_TRIAL_NOTION_FINAL_DATA_SOURCE,
  });
  const getToken = await openDriveToken(trial.HR_TRIAL_GOOGLE_CREDENTIALS_FILE);
  return {
    driveFileId: trial.HR_TRIAL_DRIVE_FILE_ID,
    deps: trialGraphDeps(trial.HR_TRIAL_DRIVE_FILE_ID, getToken, trial.HR_TRIAL_OPENAI_MODEL),
    publisher,
    verifyAdmin: bearerIdentity(trial.HR_TRIAL_ADMIN_TOKEN, trialAdmin),
  };
}
