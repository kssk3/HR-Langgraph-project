// External-trial browser regression stack. Everything listens on 127.0.0.1 only.
// - PostgreSQL: embedded, temporary, deleted on stop.
// - Providers (OAuth, Drive, Langfuse prompts, OpenAI, Notion): the backend's own loopback stand-ins
//   (backend/test/fixtures/trial-provider.mjs), with an extra switch that drops a chosen Notion create
//   response after the page exists.
// - Fastify: the real entry point (backend/dist/server/main.js) with HR_EXTERNAL_TRIAL=1.
// - Frontend: the real Astro build, served with a same-origin proxy that follows the F7 rules in
//   astro.config.mjs (only intake POST and dossier GET pass, and the intake token is added server-side).
//   The administrator token is never given to the browser side.
import { spawn } from 'node:child_process';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { createRequire } from 'node:module';
import { hostname, tmpdir } from 'node:os';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const frontend = fileURLToPath(new URL('../', import.meta.url));
const backend = fileURLToPath(new URL('../../backend/', import.meta.url));
const requireBackend = createRequire(join(backend, 'package.json'));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function listen(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server.address().port;
}

async function freePort() {
  const server = http.createServer();
  const port = await listen(server);
  await new Promise(resolve => server.close(resolve));
  return port;
}

function run(command, args, options) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', part => { output += part; });
    child.stderr.on('data', part => { output += part; });
    child.on('error', reject);
    child.on('close', code => (code === 0 ? resolve(output) : reject(new Error(`${command} ${args.join(' ')} exited ${code}\n${output}`))));
  });
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };

export async function startTrialStack({ pollMs = 300 } = {}) {
  if (!existsSync(join(backend, 'dist/server/main.js'))) throw new Error('Build the backend first: cd backend && npm run build');
  const directory = await mkdtemp(join(tmpdir(), 'hr-trial-e2e-'));
  const cleanup = [() => rm(directory, { recursive: true, force: true })];
  const stop = async () => {
    const failures = [];
    for (const step of [...cleanup].reverse()) await step().catch(error => failures.push(String(error)));
    cleanup.length = 0;
    return failures;
  };
  try {
    // 1) Frontend build into a temporary folder so the user's frontend/dist is untouched.
    const web = join(directory, 'web');
    await run(process.execPath, [join(frontend, 'node_modules/astro/bin/astro.mjs'), 'build', '--outDir', web], {
      cwd: frontend,
      env: { ...process.env, PUBLIC_POLL_MS: String(pollMs), PUBLIC_API_BASE_URL: '', MOCK_PROXY_TARGET: '', SYNTHETIC_PROXY_TARGET: '' },
    });

    // 2) PostgreSQL.
    const { default: EmbeddedPostgres } = await import(pathToFileURL(requireBackend.resolve('embedded-postgres')).href);
    const pgPort = await freePort();
    const password = randomBytes(24).toString('hex');
    const database = new EmbeddedPostgres({
      databaseDir: join(directory, 'db'), port: pgPort, user: 'hr_test', password, persistent: false,
      authMethod: 'scram-sha-256', initdbFlags: ['--locale=C'], postgresFlags: ['-h', '127.0.0.1', '-k', directory], onLog: () => {},
    });
    await database.initialise();
    await database.start();
    cleanup.push(() => database.stop());
    await database.createDatabase('screening_test');
    const databaseUrl = `postgresql://hr_test:${password}@127.0.0.1:${pgPort}/screening_test`;

    // 3) Provider stand-ins.
    const fileId = 'trial-pdf';
    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const credentials = join(directory, 'mock-service-account.json');
    await writeFile(credentials, JSON.stringify({
      type: 'service_account', client_email: 'fixture@project.example',
      private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    }), { mode: 0o600 });
    const { trialProviders } = await import(pathToFileURL(join(backend, 'test/fixtures/trial-provider.mjs')).href);
    const provider = trialProviders({ publicKey, fileId });
    const inner = http.createServer((req, res) => provider.handle(req, res));
    const innerPort = await listen(inner);
    cleanup.push(() => new Promise(resolve => { inner.closeAllConnections(); inner.close(resolve); }));
    let dropCreates = 0;
    const notionCreates = [];
    const traces = [];
    const outer = http.createServer((req, res) => {
      const chunks = [];
      req.on('data', chunk => chunks.push(chunk));
      req.on('end', () => {
        const body = Buffer.concat(chunks);
        if (!req.url.includes('/prompts/') && !req.url.startsWith('/fixture/')) {
          traces.push(req.url);
          res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
          return;
        }
        const isCreate = req.method === 'POST' && req.url === '/fixture/api.notion.com/v1/pages';
        const up = http.request({ host: '127.0.0.1', port: innerPort, method: req.method, path: req.url, headers: req.headers }, upstream => {
          const out = [];
          upstream.on('data', chunk => out.push(chunk));
          upstream.on('end', () => {
            if (isCreate) notionCreates.push({ dropped: dropCreates > 0, status: upstream.statusCode });
            if (isCreate && dropCreates > 0) {
              dropCreates -= 1;
              res.destroy();
              return;
            }
            res.writeHead(upstream.statusCode, upstream.headers).end(Buffer.concat(out));
          });
        });
        up.on('error', () => {
          // The provider fixture drops its own first create response; record it so the evidence shows both drops.
          if (isCreate) notionCreates.push({ dropped: false, droppedByFixture: true });
          res.destroy();
        });
        up.end(body);
      });
    });
    const fixtureOrigin = `http://127.0.0.1:${await listen(outer)}`;
    cleanup.push(() => new Promise(resolve => { outer.closeAllConnections(); outer.close(resolve); }));

    // 4) Fastify through the real entry point.
    const intakeToken = randomBytes(20).toString('hex');
    const adminToken = randomBytes(20).toString('hex');
    const apiPort = await freePort();
    const logs = [];
    let server;
    const env = {
      PATH: process.env.PATH,
      NODE_OPTIONS: '--import=./test/fixtures/trial-fetch.mjs',
      TRIAL_FIXTURE_URL: fixtureOrigin,
      HR_SYNTHETIC_MODE: '1',
      HR_SYNTHETIC_TOKEN: intakeToken,
      DATABASE_URL: databaseUrl,
      PORT: String(apiPort),
      LANGFUSE_BASE_URL: fixtureOrigin,
      LANGFUSE_PUBLIC_KEY: 'trial-e2e-public',
      LANGFUSE_SECRET_KEY: 'trial-e2e-private',
      LANGFUSE_OTEL_COMPRESSION: 'none',
      HR_EXTERNAL_TRIAL: '1',
      HR_TRIAL_DRIVE_FILE_ID: fileId,
      HR_TRIAL_GOOGLE_CREDENTIALS_FILE: credentials,
      HR_TRIAL_OPENAI_MODEL: 'gpt-fixture',
      OPENAI_API_KEY: 'fixture-openai',
      HR_TRIAL_NOTION_TOKEN: 'fixture-notion',
      HR_TRIAL_NOTION_APPROVAL_DATA_SOURCE: '11111111-1111-4111-8111-111111111111',
      HR_TRIAL_NOTION_FINAL_DATA_SOURCE: '22222222-2222-4222-8222-222222222222',
      HR_TRIAL_ADMIN_TOKEN: adminToken,
    };
    async function startServer() {
      const child = spawn(process.execPath, ['dist/server/main.js'], { cwd: backend, env });
      const closed = once(child, 'close');
      let text = '';
      child.stdout.setEncoding('utf8').on('data', part => { text += part; logs.push(part); });
      child.stderr.setEncoding('utf8').on('data', part => { text += part; logs.push(part); });
      server = { child, closed };
      for (let i = 0; i < 200 && !text.includes('Server listening'); i++) {
        if (child.exitCode !== null) break;
        await sleep(50);
      }
      if (!text.includes('Server listening')) {
        await stopServer('SIGKILL');
        const tail = [intakeToken, adminToken, password].reduce((value, secret) => value.split(secret).join('<redacted>'), text.slice(-4000));
        throw new Error(`Fastify did not start\n${tail}`);
      }
    }
    async function stopServer(signal = 'SIGTERM') {
      if (!server || server.child.exitCode !== null) return null;
      const { child, closed } = server;
      child.kill(signal);
      const forced = setTimeout(() => child.kill('SIGKILL'), 10_000);
      const [code, sig] = await closed;
      clearTimeout(forced);
      return { code, signal: sig };
    }
    await startServer();
    cleanup.push(() => stopServer());

    // 5) Same-origin web server with the F7 proxy rules from astro.config.mjs (toSynthetic):
    //    loopback client and Host, same Origin and Sec-Fetch-Site, only intake POST and dossier GET.
    //    A refused request gets an empty 404 and an unreachable API an empty 500, as the Vite proxy answers.
    const exchanges = [];
    const site = http.createServer((req, res) => {
      const url = req.url ?? '/';
      if (/^\/v1\/candidate(?:\/|$)/.test(url)) {
        const { host, origin } = req.headers;
        const sameOrigin = `http://${host}`;
        const fetchSite = req.headers['sec-fetch-site'];
        const loopback = req.socket.remoteAddress === '127.0.0.1' && Boolean(host) && /^127\.0\.0\.1(?::[0-9]+)?$/.test(host);
        const submit = req.method === 'POST' && url === '/v1/candidate/screen' && origin === sameOrigin
          && /^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? '');
        const lookup = req.method === 'GET' && /^\/v1\/candidate\/[a-zA-Z0-9_-]+\/dossier$/.test(url);
        if (!loopback || (origin && origin !== sameOrigin) || (fetchSite && fetchSite !== 'same-origin') || (!submit && !lookup)) {
          exchanges.push({ at: Date.now(), method: req.method, path: url, status: 404, blockedByProxy: true });
          res.writeHead(404).end();
          return;
        }
        const chunks = [];
        req.on('data', chunk => chunks.push(chunk));
        req.on('end', () => {
          const headers = { ...req.headers, host: `127.0.0.1:${apiPort}`, authorization: `Bearer ${intakeToken}` };
          delete headers.cookie;
          const up = http.request({ host: '127.0.0.1', port: apiPort, method: req.method, path: url, headers }, upstream => {
            const out = [];
            upstream.on('data', chunk => out.push(chunk));
            upstream.on('end', () => {
              const text = Buffer.concat(out).toString('utf8');
              exchanges.push({ at: Date.now(), method: req.method, path: url, status: upstream.statusCode, body: text });
              res.writeHead(upstream.statusCode, { 'content-type': upstream.headers['content-type'] ?? 'application/json' }).end(text);
            });
          });
          up.on('error', () => {
            exchanges.push({ at: Date.now(), method: req.method, path: url, status: 500, upstreamDown: true });
            res.writeHead(500).end();
          });
          up.end(Buffer.concat(chunks));
        });
        return;
      }
      let path = '/';
      try { path = normalize(decodeURIComponent(new URL(url, 'http://x').pathname)); } catch { /* serve index.html */ }
      let file = join(web, path);
      if (!file.startsWith(web + sep) || !existsSync(file) || statSync(file).isDirectory()) file = join(web, 'index.html');
      res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
      createReadStream(file).pipe(res);
    });
    const webOrigin = `http://127.0.0.1:${await listen(site)}`;
    cleanup.push(() => new Promise(resolve => { site.closeAllConnections(); site.close(resolve); }));

    const api = `http://127.0.0.1:${apiPort}/v1/candidate`;
    return {
      webOrigin,
      fileId,
      provider,
      exchanges,
      notionCreates,
      traces,
      logs: () => logs.join(''),
      secrets: [intakeToken, adminToken, password, 'fixture-openai', 'fixture-notion', 'fixture-drive-token',
        'trial-e2e-private', 'trial-e2e-public', hostname()],
      browserMustNotSee: [intakeToken, adminToken],
      dropNextNotionCreate() { dropCreates += 1; },
      serverPid: () => server?.child.pid,
      savedBy: pid => (logs.join('').match(new RegExp(`"pid":${pid},[^\\n]*"event":"screening\\.result_saved"`, 'g')) ?? []).length,
      dossiersFor(threadId) {
        return exchanges.filter(e => e.method === 'GET' && e.path.includes(threadId) && e.status === 200).map(e => JSON.parse(e.body));
      },
      // Server-side HTTP calls made by the test, never by the browser.
      async approve(threadId, body, as = 'admin') {
        const token = as === 'admin' ? adminToken : intakeToken;
        const response = await fetch(`${api}/${threadId}/admin-approval`, {
          method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: JSON.stringify(body), signal: AbortSignal.timeout(5000),
        });
        return { status: response.status, body: await response.json() };
      },
      startServer,
      stopServer,
      stop,
    };
  } catch (error) {
    await stop();
    throw error;
  }
}
