const fetchActual = globalThis.fetch;
const providers = new Set(['www.googleapis.com', 'oauth2.googleapis.com', 'api.openai.com', 'api.notion.com']);
globalThis.fetch = (input, options) => {
  const request = new Request(input, options);
  const url = new URL(request.url);
  if (providers.has(url.hostname)) {
    const fixtureUrl = new URL('/fixture/' + url.hostname + url.pathname + url.search, process.env.TRIAL_FIXTURE_URL);
    return fetchActual(fixtureUrl, {
      method: request.method, headers: request.headers, body: request.body,
      signal: request.signal, duplex: 'half', redirect: 'error',
    });
  }
  if (url.hostname !== '127.0.0.1') throw new Error('Unexpected nonlocal test request');
  return fetchActual(request);
};
