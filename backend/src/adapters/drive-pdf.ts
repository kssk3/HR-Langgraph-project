import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { screeningSignal } from '../graph/execution.js';
import type { Fact } from '../graph/types.js';
import { driveId } from './trial-identifiers.js';

const maxBytes = 2 * 1024 * 1024;
const maxPages = 10;
const maxFacts = 60;

export function readDrivePdf(fileId: string, accessToken: string, transport = fetch) {
  if (!driveId.test(fileId)) throw new Error('Invalid Drive file ID');
  const deadline = AbortSignal.timeout(8000);
  const claim = screeningSignal();
  return transport(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    redirect: 'error',
    signal: claim ? AbortSignal.any([claim, deadline]) : deadline,
  });
}

async function pdfBytes(response: Response) {
  if (!response.ok || !response.body ||
      response.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/pdf') {
    await response.body?.cancel().catch(() => {});
    throw new Error('Test Drive file is not an accessible PDF');
  }
  const chunks = [];
  let size = 0;
  for await (const bytes of response.body) {
    size += bytes.byteLength;
    if (size > maxBytes) throw new Error('Test PDF exceeds 2 MiB');
    chunks.push(Buffer.from(bytes));
  }
  const pdf = Buffer.concat(chunks);
  if (pdf.toString('ascii', 0, 5) !== '%PDF-') throw new Error('Invalid PDF signature');
  return Uint8Array.from(pdf);
}

const salaryLabel = /^희망\s*연봉\s*[:：]/;

export async function extractDriveFacts(fileId: string, response: Response): Promise<Fact[]> {
  const data = await pdfBytes(response);
  const claim = screeningSignal();
  const task = getDocument({ data, useSystemFonts: false });
  const stop = () => { void task.destroy().catch(() => {}); };
  claim?.addEventListener('abort', stop, { once: true });
  try {
    return await extractPages(fileId, await task.promise);
  } finally {
    claim?.removeEventListener('abort', stop);
    await task.destroy();
  }
}

async function extractPages(fileId: string, pdf: Awaited<ReturnType<typeof getDocument>['promise']>) {
  if (pdf.numPages > maxPages) throw new Error('Test PDF exceeds 10 pages');
  const claims: Fact[] = [];
  const pay: Fact['sources'] = [];
  for (let page = 1; page <= pdf.numPages; page++) {
    const contents = await (await pdf.getPage(page)).getTextContent();
    const lines = contents.items.map(item => 'str' in item ? item.str + (item.hasEOL ? '\n' : ' ') : '').join('');
    for (const line of lines.split('\n')) {
      const quote = line.trim();
      if (!quote || quote.length > 500) continue;
      const source = { docId: fileId, page, quote };
      if (salaryLabel.test(quote)) pay.push(source);
      else claims.push({
        id: `pdf-${page}-${claims.length + 1}`, kind: 'claim', text: quote, sources: [source],
      });
      if (claims.length + pay.length > maxFacts) throw new Error('Test PDF contains too many evidence lines');
    }
  }
  if (claims.length === 0) throw new Error('Test PDF contains no extractable evidence');
  if (pay.length > 0) claims.push({ id: 'f-pay', kind: 'claim', text: pay[0]!.quote, sources: pay });
  return claims;
}
