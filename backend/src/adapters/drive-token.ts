import { readFile } from 'node:fs/promises';
import { JWT } from 'google-auth-library';
import { z } from 'zod';

const credentialsSchema = z.object({
  type: z.literal('service_account'),
  client_email: z.email(),
  private_key: z.string().min(1),
});

export async function openDriveToken(file: string) {
  const credentials = credentialsSchema.parse(JSON.parse(await readFile(file, 'utf8')));
  const client = new JWT({
    email: credentials.client_email,
    key: credentials.private_key,
    scopes: ['https://www.googleapis.com/auth/drive.readonly'],
    transporterOptions: { fetchImplementation: globalThis.fetch, timeout: 5000, redirect: 'error', retryConfig: { retry: 0 } },
  });
  return async () => {
    const { token } = await client.getAccessToken();
    if (!token) throw new Error('Google did not return a test Drive access token');
    return token;
  };
}
