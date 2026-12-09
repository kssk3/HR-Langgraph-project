// F4 로컬 모의 HTTP 서버. 127.0.0.1에서만 듣는다. 실제 Drive·모델·Notion은 부르지 않는다.
// 실행: npm run mock  (환경 변수 MOCK_PORT 기본 8787, CONTRACTS_DIR 기본 ../docs/contracts)
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMockHandler, type MockFixtures } from './handler.ts';

export function loadFixtures(contractsDir: string): MockFixtures {
  return { http: JSON.parse(readFileSync(resolve(contractsDir, 'http.v1.json'), 'utf8')) as unknown };
}

export interface RunningMockServer {
  url: string;
  close(): Promise<void>;
}

const MAX_BODY_BYTES = 1024 * 1024;
// 제한을 넘긴 뒤 413을 다 쓰기 전까지 읽어 버릴 수 있는 상한. 넘으면 연결을 끊는다.
// 413을 다 보낸 뒤에는 Node 24가 남은 본문 읽기를 멈추고 몇 초 뒤 연결을 닫는다(측정: 약 6초). 클라이언트는 그 전에 413을 받는다.
const MAX_DISCARD_BYTES = 8 * 1024 * 1024;

class BodyTooLarge extends Error {}

function errorResponse(status: number, code: string, message: string): Response {
  return new Response(JSON.stringify({ error: { code, message } }), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

// 본문을 읽는다. 제한을 넘으면 바로 BodyTooLarge로 알리되, 요청 스트림은 닫지 않고 나머지를 읽어 버린다.
// async iterator에서 throw하면 스트림이 파괴되어 413이 클라이언트에 닿기 전에 연결이 끊길 수 있다(F4-REV-02).
function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((done, fail) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let tooLarge = false;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (tooLarge) {
        if (size > MAX_BODY_BYTES + MAX_DISCARD_BYTES) req.socket.destroy();
        return;
      }
      if (size > MAX_BODY_BYTES) {
        tooLarge = true;
        chunks.length = 0;
        fail(new BodyTooLarge());
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!tooLarge) done(Buffer.concat(chunks));
    });
    req.on('error', fail);
  });
}

async function toRequest(req: IncomingMessage, origin: string): Promise<Request> {
  const body = await readBody(req);
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) for (const item of value) headers.append(name, item);
    else if (value !== undefined) headers.set(name, value);
  }
  const method = req.method ?? 'GET';
  const hasBody = method !== 'GET' && method !== 'HEAD';
  return new Request(new URL(req.url ?? '/', origin), { method, headers, ...(hasBody ? { body } : {}) });
}

async function send(res: ServerResponse, response: Response): Promise<void> {
  res.statusCode = response.status;
  response.headers.forEach((value, name) => res.setHeader(name, value));
  res.end(Buffer.from(await response.arrayBuffer()));
}

export async function startMockServer(options: { fixtures: MockFixtures; port?: number }): Promise<RunningMockServer> {
  const handler = createMockHandler(options.fixtures);
  let origin = '';
  const server = createServer((req, res) => {
    toRequest(req, origin)
      .then((request) => handler.handle(request))
      .catch((cause: unknown) => {
        // 여기서 연결을 바로 닫으면 아직 보내는 클라이언트가 응답 대신 EPIPE를 받으므로 닫지 않는다.
        if (cause instanceof BodyTooLarge) return errorResponse(413, 'payload_too_large', 'Request body is larger than 1 MB.');
        console.error('mock server error:', cause);
        return errorResponse(500, 'mock_internal', 'Mock server error.');
      })
      .then((response) => send(res, response))
      .catch(() => res.destroy());
  });
  await new Promise<void>((done, fail) => {
    server.once('error', fail);
    server.listen(options.port ?? 0, '127.0.0.1', () => {
      server.off('error', fail);
      server.on('error', (error) => console.error('mock server error:', error));
      done();
    });
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('mock server has no TCP address');
  origin = `http://127.0.0.1:${address.port}`;
  return {
    url: origin,
    close: () =>
      new Promise<void>((done, fail) => {
        server.closeAllConnections();
        server.close((error) => (error ? fail(error) : done()));
      }),
  };
}

// import.meta.main이 없는 Node 22에서도 직접 실행을 알아보도록 실행 파일 경로를 비교한다.
if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const contractsDir = process.env['CONTRACTS_DIR'] ?? resolve(import.meta.dirname, '../../docs/contracts');
  const port = Number(process.env['MOCK_PORT'] ?? 8787);
  const running = await startMockServer({ fixtures: loadFixtures(contractsDir), port });
  console.log(`mock server: ${running.url} (synthetic fixtures from ${contractsDir})`);
}
