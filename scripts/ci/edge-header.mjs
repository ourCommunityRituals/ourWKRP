// The one place the staging smoke decides whether to send the X-OCR-CI header.
//
// Cloudflare challenges GitHub runners on stg.ourwkrp.com; the edge rule written by
// scripts/ci/cf-waf-stg-ci-skip.mjs lets a request through when it carries this header with the
// secret value. The value is a secret, so it is sent to exactly one place: the https host
// stg.ourwkrp.com on the default port, and to no other host, port, scheme or redirect target.
//
// ciEdgeHeaders(url, token) -> { 'x-ocr-ci': token } for that host, {} for everything else.
// withEdgeHeader(url, init, token) -> a fetch init that carries the header on that host and, when it
// does, forces redirect: 'manual' so the header can never follow a redirect to another host.

export const STG_HOST = 'stg.ourwkrp.com';

export function ciEdgeHeaders(url, token) {
  if (typeof token !== 'string' || token.length === 0) return {};
  let u;
  try {
    u = new URL(url);
  } catch {
    return {};
  }
  // u.host keeps a non-default port, so 'stg.ourwkrp.com:8443' is refused too.
  if (u.protocol !== 'https:' || u.host !== STG_HOST || u.username || u.password) return {};
  return { 'x-ocr-ci': token };
}

export function withEdgeHeader(url, init = {}, token = process.env.OCR_CI_EDGE_TOKEN) {
  const extra = ciEdgeHeaders(url, token);
  if (Object.keys(extra).length === 0) return init;
  return {
    ...init,
    headers: { ...(init.headers ?? {}), ...extra },
    redirect: 'manual',
  };
}
