import { trialConfigSchema } from './config.js';
import { trialAdmin } from '../contracts/index.js';
import { openDriveToken } from '../adapters/drive-token.js';
import { createNotionCardPublisher } from '../adapters/notion-cards.js';
import { trialGraphDeps } from '../adapters/trial-graph-deps.js';
import { bearerIdentity } from './bearer.js';

export async function openTrialConfig(env: NodeJS.ProcessEnv) {
  const config = trialConfigSchema.safeParse(env);
  if (!config.success) throw new Error('Required trial configuration is invalid');
  const trial = config.data;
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
