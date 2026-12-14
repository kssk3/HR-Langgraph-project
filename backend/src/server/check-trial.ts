import { configSchema, tracingConfigSchema, trialConfigSchema } from './config.js';

const schemas = [configSchema, tracingConfigSchema, trialConfigSchema];
const fieldNames = new Set(schemas.flatMap(schema => Object.keys(schema.shape)));
const invalid = new Set(
  schemas.flatMap(schema => {
    const parsed = schema.safeParse(process.env);
    return parsed.success ? [] : parsed.error.issues.map(issue => issue.path[0]);
  }),
);

if (invalid.size === 0) {
  process.stdout.write('Trial configuration format only: valid. Live connectivity, credential file existence, and permissions were not checked.\n');
} else {
  const fields = [...fieldNames].filter(name => invalid.has(name));
  process.stderr.write(['Invalid or missing trial settings:', ...fields].join('\n') + '\n');
  process.exitCode = 1;
}
