import { Injectable } from '@nestjs/common';
import { lookup } from 'node:dns/promises';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { websiteUrl, sameSite, publicAddress, crawlerAgent } from './website-policy';
import { IngestionError } from '../ingestion/ingestion-error';
export interface WebsiteResponse {
  url: string;
  status: number;
  body: string;
  contentType: string;
}
@Injectable()
export class SafeWebsiteFetcher {
  async get(
    input: string,
    root: string,
    signal: AbortSignal,
    allowed?: (url: URL) => boolean,
  ): Promise<WebsiteResponse> {
    const scope = websiteUrl(root);
    let url = websiteUrl(input);
    const bounded = AbortSignal.any([signal, AbortSignal.timeout(20000)]);
    for (let hop = 0; hop <= 3; hop++) {
      if (!sameSite(url, scope)) throw new IngestionError('WEBSITE_REDIRECT_BLOCKED');
      if (allowed && !allowed(url)) throw new IngestionError('WEBSITE_ROBOTS_BLOCKED');
      const host = url.hostname.replace(/^\[|\]$/g, '');
      // Reject mixed public/private answers and pin the selected address into the connection.
      const addresses = await this.resolve(host, bounded);
      if (!addresses.length || addresses.some((a) => !publicAddress(a.address)))
        throw new IngestionError('WEBSITE_BLOCKED_URL');
      const pinned = addresses.find((address) => address.family === 4) ?? addresses[0]!;
      const result = await new Promise<WebsiteResponse & { location?: string }>(
        (resolve, reject) => {
          const req = (url.protocol === 'https:' ? httpsRequest : httpRequest)(
            url,
            {
              agent: false,
              family: pinned.family,
              signal: bounded,
              headers: {
                'User-Agent': crawlerAgent + '/1.0',
                Accept: 'text/html,application/xhtml+xml,application/xml,text/xml,text/plain',
                'Accept-Encoding': 'identity',
              },
              lookup: (_host, _options, callback) => callback(null, pinned.address, pinned.family),
            },
            (res) => {
              const status = res.statusCode ?? 0,
                location = res.headers.location;
              if ([301, 302, 303, 307, 308].includes(status)) {
                res.destroy();
                resolve({
                  url: url.href,
                  status,
                  body: '',
                  contentType: '',
                  ...(location ? { location } : {}),
                });
                return;
              }
              if (
                res.headers['content-encoding'] &&
                res.headers['content-encoding'] !== 'identity'
              ) {
                res.destroy();
                reject(new IngestionError('WEBSITE_ENCODING_UNSUPPORTED'));
                return;
              }
              const chunks: Buffer[] = [];
              let bytes = 0;
              res.on('data', (chunk: Buffer) => {
                bytes += chunk.length;
                if (bytes > 1048576) {
                  res.destroy(new IngestionError('WEBSITE_PAGE_TOO_LARGE'));
                  return;
                }
                chunks.push(chunk);
              });
              res.on('error', reject);
              res.on('end', () =>
                resolve({
                  url: url.href,
                  status,
                  body: Buffer.concat(chunks).toString('utf8'),
                  contentType: res.headers['content-type'] ?? '',
                }),
              );
            },
          );
          req.on('error', reject);
          req.end();
        },
      ).catch((error) => {
        if (error instanceof IngestionError) throw error;
        throw new IngestionError('WEBSITE_FETCH_FAILED');
      });
      if (result.location) {
        url = websiteUrl(result.location, url.href);
        continue;
      }
      if ([301, 302, 303, 307, 308].includes(result.status))
        throw new IngestionError('WEBSITE_REDIRECT_BLOCKED');
      return result;
    }
    throw new IngestionError('WEBSITE_REDIRECT_BLOCKED');
  }
  private async resolve(host: string, signal: AbortSignal) {
    signal.throwIfAborted();
    let abort: () => void = () => undefined;
    try {
      return await Promise.race([
        lookup(host, { all: true, verbatim: true }),
        new Promise<never>((_resolve, reject) => {
          abort = () => reject(new IngestionError('WEBSITE_FETCH_FAILED'));
          signal.addEventListener('abort', abort, { once: true });
        }),
      ]);
    } finally {
      signal.removeEventListener('abort', abort);
    }
  }
}
