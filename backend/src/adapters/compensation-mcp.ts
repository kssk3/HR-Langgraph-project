import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { makeScreeningTools } from './screening-tools.js';
import type { Deps } from '../graph/deps.js';

export function useCompensationMcp(endpoint: URL, deps: Deps): Deps {
  const { checkBand } = makeScreeningTools(deps.extractFacts, async arguments_ => {
    const client = new Client({ name: 'hr-screening-server', version: '0.1.0' });
    const timeout = 3000;
    try {
      await client.connect(new StreamableHTTPClientTransport(endpoint), { timeout });
      const response = await client.callTool(
        { name: 'check_compensation_band', arguments: arguments_ }, { timeout },
      );
      if (response.isError || !response.structuredContent) {
        throw new Error('The compensation tool did not return a usable result');
      }
      return response.structuredContent;
    } finally {
      await client.close();
    }
  }, role => role === 'backend_developer' ? 'mid' : undefined);

  return {
    ...deps,
    checkBand(input) {
      if (input.role === 'synthetic_hold') return deps.checkBand(input);
      const role = input.role === 'backend' ? 'backend_developer' : input.role;
      return checkBand({ ...input, role });
    },
  };
}
