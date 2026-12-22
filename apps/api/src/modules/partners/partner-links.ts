export const partnerBasePath = '/api/v2';

function httpsUrl(value?: string) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return null;
    return url.href.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

export function partnerLinks() {
  const endpoint = httpsUrl(process.env.PARTNER_API_ENDPOINT);
  const origin = httpsUrl(process.env.SUPPORT_WEB_ORIGIN);
  const docsUrl = httpsUrl(process.env.PARTNER_API_DOCS_URL)
    ?? (endpoint ? endpoint + '/docs' : null)
    ?? (origin ? new URL(partnerBasePath + '/docs', origin).href : null)
    ?? localDocsUrl();
  return { endpoint, docsUrl };
}

// The local dev server is reachable only from Telegram Desktop on this machine.
function localDocsUrl() {
  if (process.env.NODE_ENV === 'production' ||
    !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/i.test(process.env.CORS_ORIGIN?.trim() ?? '')) return null;
  const port = Number(process.env.PORT ?? 3001);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  return `http://127.0.0.1:${port}${partnerBasePath}/docs`;
}
