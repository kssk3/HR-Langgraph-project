import { readFile } from 'node:fs/promises';
import * as z from 'zod/v4';

const nonEmpty = z.string().min(1);
const period = z.enum(['annual', 'monthly']);

export const compensationInput = z.strictObject({
  role: nonEmpty,
  level: nonEmpty.optional(),
  verifiedYears: z.number().nonnegative().optional(),
  amount: z.number().nonnegative().optional(),
  currency: nonEmpty,
  period,
  policyVersion: nonEmpty.optional(),
}).refine(
  ({ level, verifiedYears }) => (level === undefined) !== (verifiedYears === undefined),
  'Provide either level or verifiedYears.',
).meta({ oneOf: [{ required: ['level'] }, { required: ['verifiedYears'] }] });

const policySchema = z.object({
  policyVersion: nonEmpty,
  role: nonEmpty,
  level: nonEmpty,
  currency: nonEmpty,
  period,
  ruleId: nonEmpty,
  band: z.object({ min: z.number().nonnegative(), max: z.number().nonnegative() })
    .refine(({ min, max }) => min <= max),
});

const policyFiles = new Map([
  ['v1', new URL('../data/policies/v1.json', import.meta.url)],
  ['v2', new URL('../data/policies/v2.json', import.meta.url)],
]);
const currentVersion = 'v2';

type RuleEvidence = Pick<z.infer<typeof policySchema>, 'band' | 'ruleId' | 'policyVersion'>;

type CompensationResult =
  | ({ result: 'within_band' | 'above_band' | 'below_band' } & RuleEvidence)
  | ({ result: 'unknown'; reason: 'amount_missing' } & RuleEvidence)
  | { result: 'unknown'; reason: 'policy_unavailable' | 'level_unresolved' };

async function readPolicy(version: string) {
  const file = policyFiles.get(version);
  if (!file) return undefined;

  try {
    const raw: unknown = JSON.parse(await readFile(file, 'utf8'));
    const policy = policySchema.safeParse(raw);
    if (policy.success && policy.data.policyVersion === version) return policy.data;
  } catch {
    return undefined;
  }
}

export async function checkCompensation(input: z.infer<typeof compensationInput>): Promise<CompensationResult> {
  if (input.level === undefined) return { result: 'unknown', reason: 'level_unresolved' };

  const policy = await readPolicy(input.policyVersion ?? currentVersion);
  if (!policy || policy.role !== input.role || policy.currency !== input.currency || policy.period !== input.period) {
    return { result: 'unknown', reason: 'policy_unavailable' };
  }
  if (policy.level !== input.level) return { result: 'unknown', reason: 'level_unresolved' };

  const { band, ruleId, policyVersion } = policy;
  const evidence = { band, ruleId, policyVersion };
  if (input.amount === undefined) return { result: 'unknown', reason: 'amount_missing', ...evidence };
  if (input.amount < band.min) return { result: 'below_band', ...evidence };
  if (input.amount > band.max) return { result: 'above_band', ...evidence };
  return { result: 'within_band', ...evidence };
}
