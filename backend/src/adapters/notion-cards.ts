import { z } from 'zod';
import type { CardPublisher, CardRef, ScreeningCard } from '../contracts/index.js';

const origin = 'https://api.notion.com/v1';
const apiVersion = '2025-09-03';
const titleProperty = 'Name';
const keyProperty = 'Request Key';

const notionId = z.string()
  .regex(/^(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i)
  .transform(value => {
    const id = value.toLowerCase().replaceAll('-', '');
    return [id.slice(0, 8), id.slice(8, 12), id.slice(12, 16), id.slice(16, 20), id.slice(20)].join('-');
  });
const safeNotionUrl = z.url({ protocol: /^https$/ }).refine(value => {
  const url = URL.parse(value);
  return url !== null && !url.username && !url.password;
});
const notionPage = z.object({
  object: z.literal('page'),
  id: notionId,
  url: safeNotionUrl,
  parent: z.object({ type: z.literal('data_source_id'), data_source_id: notionId }),
  in_trash: z.literal(false),
  archived: z.literal(false).optional(),
  properties: z.object({
    [keyProperty]: z.object({
      type: z.literal('rich_text'),
      rich_text: z.array(z.object({
        type: z.literal('text'),
        text: z.object({ content: z.string() }),
      })),
    }),
  }),
});
const notionResults = z.object({
  object: z.literal('list'),
  results: z.array(z.unknown()),
  has_more: z.literal(false),
  next_cursor: z.null(),
  request_status: z.object({ type: z.literal('complete') }).optional(),
});

interface NotionOptions {
  token: string;
  approvalDataSourceId: string;
  finalDataSourceId: string;
  fetch?: typeof fetch;
}

function requireText(value: string, limit: number, message: string) {
  if (value.trim() === '' || value.length > limit || /[\x00\uD800-\uDFFF]/u.test(value)) {
    throw new Error(message);
  }
}

function text(content: string) {
  return { type: 'text', text: { content } };
}

function serialize(input: unknown, failure: string) {
  const body = JSON.stringify(input);
  if (Buffer.byteLength(body) > 500_000) throw new Error(failure);
  return body;
}

function confirmedCard(
  value: unknown, source: string, key: string, failure: string,
): CardRef {
  const page = notionPage.safeParse(value);
  if (!page.success || page.data.parent.data_source_id !== source ||
      page.data.properties[keyProperty].rich_text.map(part => part.text.content).join('') !== key) {
    throw new Error(failure);
  }
  return { pageId: page.data.id, url: page.data.url };
}

export function createNotionCardPublisher({
  token, approvalDataSourceId, finalDataSourceId, fetch: transport = globalThis.fetch,
}: NotionOptions): CardPublisher {
  const approval = notionId.safeParse(approvalDataSourceId);
  const final = notionId.safeParse(finalDataSourceId);
  if (!approval.success || !final.success || approval.data === final.data) {
    throw new Error('Configure two separate Notion data sources.');
  }
  if (!/^[!-~]+$/.test(token)) throw new Error('Configure a Notion integration token.');
  const ids = { approval: approval.data, final: final.data };

  async function post(path: string, body: string, failure: string): Promise<unknown> {
    let response: Response;
    try {
      response = await transport(origin + path, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
          'Notion-Version': apiVersion,
        },
        body,
        redirect: 'error',
        signal: AbortSignal.timeout(5_000),
      });
    } catch {
      throw new Error(failure);
    }
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      throw new Error(failure + ' (HTTP ' + response.status + ')');
    }
    try {
      return await response.json();
    } catch {
      throw new Error(failure);
    }
  }

  function prepareCreate({ kind, key, title, sections }: ScreeningCard) {
    const failure = 'Notion card creation could not be confirmed.';
    requireText(key, 2_000, failure);
    requireText(title, 2_000, failure);
    const sectionsPerBlock = Math.max(1, Math.ceil(sections.length / 100));
    const children = [];
    for (let i = 0; i < sections.length; i += sectionsPerBlock) {
      const group = sections.slice(i, i + sectionsPerBlock);
      for (const section of group) requireText(section, 100_000, failure);
      const paragraph = group.join('\n');
      // Split by code point so a chunk cannot bisect a supplementary character.
      const chunks = paragraph.length <= 2_000 ? [paragraph] : paragraph.match(/.{1,1000}/gsu) ?? [];
      if (chunks.length > 100) throw new Error(failure);
      children.push({ object: 'block', type: 'paragraph', paragraph: { rich_text: chunks.map(text) } });
    }
    const source = ids[kind];
    const body = serialize({
      parent: { type: 'data_source_id', data_source_id: source },
      properties: {
        [titleProperty]: { type: 'title', title: [text(title)] },
        [keyProperty]: { type: 'rich_text', rich_text: [text(key)] },
      },
      children,
    }, failure);
    return async () => confirmedCard(await post('/pages', body, failure), source, key, failure);
  }

  return {
    async find(kind, key) {
      const failure = 'Notion card lookup could not be confirmed.';
      requireText(key, 2_000, failure);
      const body = serialize({
        page_size: 2,
        filter: { property: keyProperty, rich_text: { equals: key } },
      }, failure);
      const response = notionResults.safeParse(await post('/data_sources/' + ids[kind] + '/query', body, failure));
      if (!response.success || response.data.results.length > 1) throw new Error(failure);
      if (response.data.results.length === 0) return null;
      return confirmedCard(response.data.results[0], ids[kind], key, failure);
    },

    prepareCreate,
    async create(card) {
      return prepareCreate(card)();
    },
  };
}
