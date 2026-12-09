import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createNotionCardPublisher } from '../../dist/adapters/notion-cards.js';

const approvalDataSourceId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const finalDataSourceId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const pageId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const url = 'https://www.notion.so/dddddddddddd4ddd8ddddddddddddddd';
const token = 'synthetic-token-for-notion-adapter-tests';
const card = {
  kind: 'approval',
  key: 'synthetic-thread:admin-review:v1',
  title: '관리자 확인 요청',
  sections: ['미합의 사유: 연봉 상한 초과', '확인할 항목: 직급 협의', '근거: evidence-band'],
};

function page(source = approvalDataSourceId, key = card.key) {
  return {
    object: 'page',
    id: pageId,
    url,
    parent: { type: 'data_source_id', data_source_id: source },
    in_trash: false,
    properties: {
      'Request Key': { type: 'rich_text', rich_text: [{ type: 'text', text: { content: key } }] },
    },
  };
}

function results(pages, nextCursor = null) {
  return { object: 'list', results: pages, has_more: nextCursor !== null, next_cursor: nextCursor };
}

function setup(reply) {
  const requests = [];
  const publisher = createNotionCardPublisher({
    token,
    approvalDataSourceId,
    finalDataSourceId,
    fetch: async (input, init) => {
      const request = new Request(input, init);
      requests.push(request.clone());
      return reply(request);
    },
  });
  return { publisher, requests };
}

// Behavior: the stored request key identifies a single Notion page of the requested kind.
// Guarantees: lookup uses the exact key and reports uncertainty if a unique match cannot be verified.
test('finds an approval page by exact request key using the Notion data source API', async () => {
  const { publisher, requests } = setup(() => Response.json(results([page()])));
  assert.deepEqual(await publisher.find('approval', card.key), { pageId, url });
  assert.equal(requests.length, 1);
  const [request] = requests;
  assert.equal(request.url, `https://api.notion.com/v1/data_sources/${approvalDataSourceId}/query`);
  assert.equal(request.method, 'POST');
  assert.equal(request.headers.get('authorization'), `Bearer ${token}`);
  assert.equal(request.headers.get('notion-version'), '2025-09-03');
  assert.deepEqual((await request.json()).filter, {
    property: 'Request Key', rich_text: { equals: card.key },
  });
});

test('only returns a missing-card result after a complete lookup with no matches', async () => {
  const { publisher } = setup(() => Response.json(results([])));
  assert.equal(await publisher.find('approval', card.key), null);
});

for (const [label, response] of [
  ['two matches', results([page(), page()])],
  ['further results', results([page()], 'remaining-page')],
  ['an inconsistent pagination cursor', { ...results([]), next_cursor: 'remaining-page' }],
  ['an incomplete query result', { ...results([]), request_status: { type: 'incomplete' } }],
  ['a result under another parent', results([page(finalDataSourceId)])],
  ['a result with a different key', results([page(approvalDataSourceId, 'other-key')])],
  ['a page URL without HTTPS', results([{ ...page(), url: 'http://www.notion.so/not-https' }])],
  ['a trashed match', results([{ ...page(), in_trash: true }])],
  ['an invalid list result', { results: [] }],
]) {
  test(`fails closed when the key lookup returns ${label}`, async () => {
    const { publisher } = setup(() => Response.json(response));
    await assert.rejects(() => publisher.find('approval', card.key), /Notion card lookup/);
  });
}

// Behavior: approval and final pages go to separate data sources, each with its own request key.
// Guarantees: a page includes the supplied title and human-readable content.
test('creates separate approval and final pages with the supplied key, title, and card text', async () => {
  const { publisher, requests } = setup(async request => {
    const body = await request.json();
    return Response.json(page(body.parent.data_source_id, body.properties['Request Key'].rich_text[0].text.content));
  });
  const finalCard = {
    ...card, kind: 'final', key: 'synthetic-thread:decision-v1', title: '최종 결과',
    sections: ['관리자 승인으로 면접 진행', '근거: evidence-band'],
  };
  await publisher.create(card);
  assert.deepEqual(await publisher.create(finalCard), { pageId, url });
  const bodies = await Promise.all(requests.map(request => request.json()));
  for (const [i, expectedCard] of [card, finalCard].entries()) {
    const request = requests[i];
    const body = bodies[i];
    assert.equal(request.url, 'https://api.notion.com/v1/pages');
    assert.equal(request.method, 'POST');
    assert.deepEqual(body.parent, {
      type: 'data_source_id', data_source_id: i === 0 ? approvalDataSourceId : finalDataSourceId,
    });
    assert.equal(body.properties['Request Key'].rich_text[0].text.content, expectedCard.key);
    assert.equal(body.properties.Name.title[0].text.content, expectedCard.title);
    assert.deepEqual(body.children.map(block => block.paragraph.rich_text[0].text.content), expectedCard.sections);
  }
});

test('does not follow redirects or retry a failed Notion write, and omits the body from its error', async () => {
  const { publisher, requests } = setup(() => Response.json({ message: token }, { status: 503 }));
  await assert.rejects(() => publisher.create(card), error => {
    assert.match(error.message, /Notion card creation/);
    assert.ok(!error.message.includes(token));
    return true;
  });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].redirect, 'error');
});

test('preserves supplementary characters when sending a long card section', async () => {
  const { publisher, requests } = setup(() => Response.json(page()));
  const section = '가'.repeat(999) + '🧪'.repeat(1_000);
  await publisher.create({ ...card, sections: [section] });
  const [{ children }] = await Promise.all(requests.map(request => request.json()));
  const parts = children[0].paragraph.rich_text.map(part => part.text.content);
  assert.ok(parts.length > 1);
  for (const part of parts) {
    assert.ok(part.length <= 2_000);
    assert.equal(part.isWellFormed(), true);
  }
  assert.equal(parts.join(''), section);
});

test('creates one card for 121 sections without dropping content or line breaks', async () => {
  const { publisher, requests } = setup(() => Response.json(page()));
  const sections = [
    '미합의 사유: 연봉 상한 초과',
    ...Array.from({ length: 20 }, (_, i) => `확인할 항목 ${i + 1}`),
    ...Array.from({ length: 100 }, (_, i) => `근거 ${i + 1}`),
  ];
  assert.deepEqual(await publisher.create({ ...card, sections }), { pageId, url });
  assert.equal(requests.length, 1);
  const [{ children }] = await Promise.all(requests.map(request => request.json()));
  assert.ok(children.length <= 100);
  const paragraphs = children.map(block => {
    assert.ok(block.paragraph.rich_text.length <= 100);
    return block.paragraph.rich_text.map(part => part.text.content).join('');
  });
  assert.equal(paragraphs.join('\n'), sections.join('\n'));
});

test('rejects two representations of the same Notion data source before a request', () => {
  assert.throws(() => createNotionCardPublisher({
    token,
    approvalDataSourceId,
    finalDataSourceId: approvalDataSourceId.replaceAll('-', '').toUpperCase(),
    fetch: () => assert.fail('configuration errors must prevent requests'),
  }), /separate Notion data sources/);
});
