import assert from 'node:assert/strict';
import { createVerify } from 'node:crypto';

function fixturePdf() {
  const content = [
    'BT /F1 12 Tf 40 100 Td (Fixture-only message queue) Tj',
    '0 -20 Td (Implemented retries and backoff) Tj',
    '0 -20 Td (Tested interruption recovery) Tj ET',
  ].join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = ['0000000000 65535 f \n'];
  objects.forEach((value, index) => {
    offsets.push(`${String(pdf.length).padStart(10, '0')} 00000 n \n`);
    pdf += `${index + 1} 0 obj\n${value}\nendobj\n`;
  });
  return pdf + `xref\n0 6\n${offsets.join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${pdf.length}\n%%EOF\n`;
}

export function trialProviders({ publicKey, fileId }) {
  const cards = new Map();
  const prompts = [];
  const modelInputs = [];
  let downloads = 0;
  let createCalls = 0;
  let dropNextCreate = true;
  let hold = false;
  const diagnostics = [];

  function send(response, value) {
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(value));
  }

  async function route(request, response) {
    const { pathname, searchParams } = new URL(request.url, 'http://127.0.0.1');
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString('utf8');
    if (pathname === '/fixture/oauth2.googleapis.com/token') {
      const assertion = new URLSearchParams(raw).get('assertion');
      const [header, claims, signature] = assertion.split('.');
      assert.ok(createVerify('RSA-SHA256').update(header + '.' + claims).verify(publicKey, signature, 'base64url'));
      assert.equal(JSON.parse(Buffer.from(claims, 'base64url')).scope, 'https://www.googleapis.com/auth/drive.readonly');
      return send(response, { access_token: 'fixture-drive-token', expires_in: 3600 });
    }
    if (pathname === `/fixture/www.googleapis.com/drive/v3/files/${fileId}`) {
      assert.equal(searchParams.get('alt'), 'media');
      assert.equal(request.headers.authorization, 'Bearer fixture-drive-token');
      downloads++;
      return response.writeHead(200, { 'content-type': 'application/pdf' }).end(fixturePdf());
    }
    if (pathname.includes('/prompts/')) {
      const name = pathname.split('/').at(-1);
      assert.match(name, /^screen-(tech|hr)$/);
      const version = name.endsWith('tech') ? 3 : 5;
      prompts.push({ name, label: searchParams.get('label'), version: searchParams.get('version') });
      return send(response, { type: 'text', name, version, prompt: 'Facts: {{facts}} Band: {{band}}',
        config: {}, labels: ['production'], tags: [] });
    }
    if (pathname === '/fixture/api.openai.com/v1/chat/completions') {
      assert.equal(request.headers.authorization, 'Bearer fixture-openai');
      const body = JSON.parse(raw);
      const message = body.messages.at(-1).content;
      assert.match(message, /Fixture-only message queue/);
      modelInputs.push(body);
      const parsed = {
        verdict: hold ? 'hold' : 'pass',
        reasons: [{ text: 'The fixture gives concrete queue evidence.', factIds: ['pdf-1-1'] }],
        openIssues: hold ? ['fixture-needs-verification'] : [],
      };
      return send(response, { id: 'fixture-completion', object: 'chat.completion', created: 1,
        model: body.model, choices: [{ index: 0, message: { role: 'assistant', content: JSON.stringify(parsed) },
          finish_reason: 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 30, total_tokens: 130 } });
    }
    if (pathname.endsWith('/query')) {
      const { filter } = JSON.parse(raw);
      assert.equal(filter.property, 'Request Key');
      const key = filter.rich_text.equals;
      const card = cards.get(key);
      return send(response, { object: 'list', results: card ? [card] : [], has_more: false, next_cursor: null });
    }
    if (pathname === '/fixture/api.notion.com/v1/pages') {
      assert.equal(request.headers.authorization, 'Bearer fixture-notion');
      createCalls++;
      const body = JSON.parse(raw);
      const key = body.properties['Request Key'].rich_text[0].text.content;
      assert.equal(cards.has(key), false);
      const id = '98765432-11aa-4aaa-8aaa-' + String(createCalls).padStart(12, '0');
      const card = {
        object: 'page', id, url: 'https://www.notion.so/' + id,
        parent: body.parent, in_trash: false,
        properties: { 'Request Key': { type: 'rich_text', ...body.properties['Request Key'] } },
      };
      cards.set(key, card);
      if (dropNextCreate) {
        dropNextCreate = false;
        response.destroy();
        return;
      }
      return send(response, card);
    }
    response.writeHead(404).end();
  }

  return {
    cards, prompts, modelInputs, diagnostics,
    requestHold() { hold = true; },
    get downloads() { return downloads; },
    get createCalls() { return createCalls; },
    handle(request, response) {
      void route(request, response).catch(error => {
        diagnostics.push(error.message);
        response.writeHead(500).end();
      });
    },
  };
}
