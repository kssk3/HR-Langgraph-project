import { z } from 'zod';
import { driveId, notionId, notionToken } from '../adapters/trial-identifiers.js';

const bearerToken = z.string().regex(/^[a-fA-F0-9]{32,}$/);
const nonblank = z.string().refine(value => value.trim().length > 0);

function decodableDatabaseCredentials(url: URL) {
  try {
    decodeURIComponent(url.username);
    decodeURIComponent(url.password);
    return true;
  } catch {
    return false;
  }
}

export const configSchema = z.object({
  HR_SYNTHETIC_MODE: z.literal('1'),
  HR_EXTERNAL_TRIAL: z.enum(['0', '1']).default('0'),
  HR_SYNTHETIC_TOKEN: bearerToken,
  HR_COMPENSATION_MCP_URL: z.preprocess(
    value => value === '' ? undefined : value,
    z.url().transform(url => new URL(url)).refine(url =>
      url.protocol === 'http:' && url.hostname === '127.0.0.1' && url.pathname === '/mcp' &&
      !url.username && !url.password && !url.href.includes('?') && !url.href.includes('#'),
    ).optional(),
  ),
  PORT: z.coerce.number().int().min(1).max(65535).default(3101),
  DATABASE_URL: z.url().transform(url => new URL(url)).refine(
    url => ['postgresql:', 'postgres:'].includes(url.protocol) &&
      url.hostname === '127.0.0.1' && /^\/[a-z][a-z0-9_]*_test$/.test(url.pathname) &&
      !url.search && !url.hash && Boolean(url.username),
    'Use a separate loopback PostgreSQL database whose name ends in _test.',
  ).refine(decodableDatabaseCredentials),
});

export const tracingConfigSchema = z.object({
  LANGFUSE_PUBLIC_KEY: z.string().trim().min(1),
  LANGFUSE_SECRET_KEY: z.string().trim().min(1),
  LANGFUSE_BASE_URL: z.url().transform(value => new URL(value)).refine(
    url => (url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === '127.0.0.1')) &&
      !url.username && !url.password && !url.href.includes('?') && !url.href.includes('#'),
    'Use an HTTPS Langfuse base URL or the numeric HTTP loopback address for a test collector.',
  ),
});

const trialIdentities = z.object({
  HR_SYNTHETIC_TOKEN: bearerToken,
  HR_TRIAL_ADMIN_TOKEN: bearerToken,
});
const notionSources = z.object({
  HR_TRIAL_NOTION_APPROVAL_DATA_SOURCE: notionId,
  HR_TRIAL_NOTION_FINAL_DATA_SOURCE: notionId,
});

export const trialConfigSchema = z.object({
  HR_EXTERNAL_TRIAL: z.literal('1'),
  HR_TRIAL_DRIVE_FILE_ID: z.string().regex(driveId),
  HR_TRIAL_GOOGLE_CREDENTIALS_FILE: nonblank,
  HR_TRIAL_OPENAI_MODEL: nonblank,
  OPENAI_API_KEY: nonblank,
  HR_TRIAL_NOTION_TOKEN: z.string().regex(notionToken),
  ...trialIdentities.shape,
  ...notionSources.shape,
}).refine(trial => trial.HR_SYNTHETIC_TOKEN !== trial.HR_TRIAL_ADMIN_TOKEN, {
  path: ['HR_TRIAL_ADMIN_TOKEN'],
  when: payload => trialIdentities.safeParse(payload.value).success,
}).refine(trial => trial.HR_TRIAL_NOTION_APPROVAL_DATA_SOURCE !== trial.HR_TRIAL_NOTION_FINAL_DATA_SOURCE, {
  path: ['HR_TRIAL_NOTION_FINAL_DATA_SOURCE'],
  when: payload => notionSources.safeParse(payload.value).success,
});
