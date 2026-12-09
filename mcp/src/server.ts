import { toNodeHandler } from '@modelcontextprotocol/node';
import {
  createMcpHandler,
  McpServer,
  validateHostHeader,
  validateOriginHeader,
} from '@modelcontextprotocol/server';
import { createServer } from 'node:http';
import { checkCompensation, compensationInput } from './compensation.js';

const loopbackHostnames = ['127.0.0.1', 'localhost'];

export function createCompensationServer() {
  const mcpHandler = createMcpHandler(() => {
    const server = new McpServer({ name: 'hr-compensation', version: '0.1.0' });
    server.registerTool('check_compensation_band', {
      description: 'Compare requested pay against a fictional, versioned compensation band.',
      inputSchema: compensationInput,
      annotations: { readOnlyHint: true },
    }, async (input) => {
      const result = await checkCompensation(input);
      return {
        content: [{ type: 'text', text: JSON.stringify(result) }],
        structuredContent: result,
      };
    });
    return server;
  });
  const handleMcp = toNodeHandler(mcpHandler);

  return createServer((request, response) => {
    if (request.url !== '/mcp') {
      response.writeHead(404).end();
      return;
    }

    if (!validateHostHeader(request.headers.host, loopbackHostnames).ok ||
        !validateOriginHeader(request.headers.origin, loopbackHostnames).ok) {
      response.writeHead(403).end();
      return;
    }

    void handleMcp(request, response);
  });
}
