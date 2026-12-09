import * as z from 'zod/v4';
import { createCompensationServer } from './server.js';

const port = z.coerce.number().int().min(1).max(65535).parse(process.env.PORT ?? '3100');
const host = '127.0.0.1';
const server = createCompensationServer();

server.listen(port, host, () => {
  process.stdout.write(`Compensation MCP: http://${host}:${port}/mcp\n`);
});
