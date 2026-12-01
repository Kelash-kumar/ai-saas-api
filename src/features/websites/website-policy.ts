import ipaddr from 'ipaddr.js';
import type { WebsiteConfig } from '../../contracts/website';
import { IngestionError } from '../ingestion/ingestion-error';
export const crawlerAgent = 'AiSaasBot';
export function publicAddress(value: string): boolean {
  try {
    return ipaddr.process(value).range() === 'unicast';
  } catch {
    return false;
  }
}
export function websiteUrl(value: string, base?: string): URL {
  let u: URL;
  try {
    u = new URL(value, base);
  } catch {
    throw new IngestionError('WEBSITE_INVALID_URL');
  }
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (
    !['http:', 'https:'].includes(u.protocol) ||
    u.username ||
    u.password ||
    u.port ||
    u.href.length > 2048 ||
    host.endsWith('.') ||
    (!host.includes('.') && !host.includes(':')) ||
    /(^|\.)(localhost|local|internal|invalid|test)$/.test(host)
  )
    throw new IngestionError('WEBSITE_BLOCKED_URL');
  if (ipaddr.isValid(host) && !publicAddress(host)) throw new IngestionError('WEBSITE_BLOCKED_URL');
  for (const key of [...u.searchParams.keys()]) {
    if (/^(utm_|fbclid$|gclid$)/i.test(key)) u.searchParams.delete(key);
    else if (/token|password|secret|session|api[_-]?key|authorization/i.test(key))
      throw new IngestionError('WEBSITE_BLOCKED_URL');
  }
  u.hash = '';
  u.searchParams.sort();
  return u;
}
export function sameSite(url: URL, root: URL): boolean {
  return (
    url.origin === root.origin ||
    (root.protocol === 'http:' && url.protocol === 'https:' && url.hostname === root.hostname)
  );
}
export function permittedPage(url: string, config: WebsiteConfig): boolean {
  try {
    const u = websiteUrl(url),
      root = websiteUrl(config.url);
    const path = decodeURIComponent(u.pathname);
    const match = (prefix: string) =>
      prefix === '/' || path === prefix || path.startsWith(prefix.replace(/\/$/, '') + '/');
    return (
      sameSite(u, root) &&
      (!config.includePaths.length || config.includePaths.some(match)) &&
      !config.excludePaths.some(match)
    );
  } catch {
    return false;
  }
}
