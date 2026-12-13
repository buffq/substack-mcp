/**
 * Pure-HTTP Substack JSON API client with strict SSRF protection,
 * redirect re-validation, bounded response size, retry/backoff on 429/5xx,
 * AbortSignal timeout, and bounded concurrency helper.
 */

import { InputValidationError } from './schema.js';
import { createSafeLogger, silentLogger } from './utils/logger.js';

export const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (compatible; substack-mcp/1.0.0; +https://github.com/buffq/substack-mcp)';
export const DEFAULT_TIMEOUT_MS = 15_000;
export const DEFAULT_MAX_RETRIES = 3;
export const DEFAULT_MAX_RESPONSE_BYTES = 10 * 1024 * 1024; // 10 MB hard cap
export const DEFAULT_MAX_REDIRECTS = 3;

const FORBIDDEN_HOST_SUFFIXES = [
  '.local',
  '.internal',
  '.localhost',
  '.localdomain',
  '.home.arpa',
  '.arpa',
  '.lan',
  '.corp',
  '.intranet'
];

const FORBIDDEN_EXACT_HOSTS = new Set([
  'localhost',
  'metadata',
  'metadata.google.internal',
  'metadata.goog',
  'instance-data',
  '169.254.169.254'
]);

/**
 * Detect whether a hostname string is any IPv4/IPv6 literal (including obfuscated numeric,
 * octal, or hexadecimal IPv4 forms, or bracketed IPv6).
 *
 * @param {string} hostname
 * @returns {boolean}
 */
export function isIpLiteralHost(hostname) {
  if (!hostname) return true;
  const h = hostname.trim().toLowerCase();
  // Bracketed or raw IPv6 (contains `:`)
  if (h.includes(':') || h.startsWith('[') || h.endsWith(']')) return true;
  // Pure decimal / hex integer IP (e.g. `2130706433` or `0x7f000001`)
  if (/^(?:0x[0-9a-f]+|\d+)$/i.test(h)) return true;
  // Dotted numeric IPv4 (decimal, octal, or hex octets like `127.0.0.1`, `0177.0.0.1`, `127.1`)
  const parts = h.split('.');
  if (parts.length >= 2 && parts.length <= 4 && parts.every((p) => /^(?:0x[0-9a-f]+|0[0-7]*|\d+)$/i.test(p))) {
    return true;
  }
  return false;
}

/**
 * Strictly validate that a URL is a public HTTPS URL safe against SSRF:
 *  - Scheme must be `https:`
 *  - No embedded username/password credentials
 *  - No custom non-443 ports
 *  - No localhost, IP literals (IPv4/IPv6/decimal/hex/octal), `.local`, `.internal`, `.arpa`, metadata hosts
 *  - Must contain a valid public domain with a valid TLD
 *
 * @param {string} rawUrl
 * @returns {URL}
 */
export function validatePublicHttpsUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new InputValidationError('URL must be a non-empty string');
  }

  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new InputValidationError(`Invalid URL "${rawUrl}"`);
  }

  if (parsed.protocol !== 'https:') {
    throw new InputValidationError(`SSRF guard: only https:// URLs are permitted (got "${parsed.protocol}")`);
  }

  if (parsed.username || parsed.password) {
    throw new InputValidationError('SSRF guard: URLs with embedded credentials are forbidden');
  }

  if (parsed.port && parsed.port !== '443') {
    throw new InputValidationError(`SSRF guard: non-standard port "${parsed.port}" is forbidden`);
  }

  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (!host) {
    throw new InputValidationError('SSRF guard: URL hostname is empty');
  }

  if (FORBIDDEN_EXACT_HOSTS.has(host)) {
    throw new InputValidationError(`SSRF guard: host "${host}" is forbidden`);
  }

  for (const suffix of FORBIDDEN_HOST_SUFFIXES) {
    if (host.endsWith(suffix)) {
      throw new InputValidationError(`SSRF guard: private/internal host "${host}" is forbidden`);
    }
  }

  if (isIpLiteralHost(host)) {
    throw new InputValidationError(`SSRF guard: IP literal host "${host}" is forbidden`);
  }

  const labels = host.split('.');
  if (labels.length < 2) {
    throw new InputValidationError(`SSRF guard: host "${host}" must be a fully qualified public domain`);
  }

  const tld = labels[labels.length - 1];
  if (!/^(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/.test(tld)) {
    throw new InputValidationError(`SSRF guard: invalid public TLD in host "${host}"`);
  }

  for (const label of labels) {
    if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) {
      throw new InputValidationError(`SSRF guard: malformed hostname label "${label}" in "${host}"`);
    }
  }

  return parsed;
}

/**
 * Bounded-concurrency async map preserving input order.
 *
 * @template T, R
 * @param {T[]} items
 * @param {number} concurrency
 * @param {(item: T, index: number) => Promise<R>} worker
 * @returns {Promise<R[]>}
 */
export async function runWithConcurrency(items, concurrency, worker) {
  const list = Array.isArray(items) ? items : [];
  if (list.length === 0) return [];
  const limit = Math.max(1, Math.min(20, Math.floor(Number(concurrency) || 1)));
  const results = new Array(list.length);
  let nextIdx = 0;

  async function runWorker() {
    while (nextIdx < list.length) {
      const idx = nextIdx;
      nextIdx += 1;
      results[idx] = await worker(list[idx], idx);
    }
  }

  const workerCount = Math.min(limit, list.length);
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfterMs(headerValue) {
  if (!headerValue) return null;
  const trimmed = String(headerValue).trim();
  if (/^\d+$/.test(trimmed)) {
    return Math.min(10_000, Math.max(250, Number(trimmed) * 1000));
  }
  const parsedDate = Date.parse(trimmed);
  if (Number.isFinite(parsedDate)) {
    const delta = parsedDate - Date.now();
    if (delta > 0) return Math.min(10_000, Math.max(250, delta));
  }
  return null;
}

async function readBoundedText(response, maxBytes) {
  const contentLengthHeader = response.headers?.get?.('content-length');
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new Error(`Response body exceeds maximum allowed size (${declared} > ${maxBytes} bytes)`);
    }
  }

  // Stream chunks when ReadableStream is available (real fetch)
  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    const chunks = [];
    let totalBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new Error(`Response body exceeded maximum allowed size (${maxBytes} bytes)`);
        }
        chunks.push(decoder.decode(value, { stream: true }));
      }
      chunks.push(decoder.decode());
      return chunks.join('');
    } finally {
      reader.releaseLock();
    }
  }

  // Fallback for mocked responses in tests
  const text = await response.text();
  if (Buffer.byteLength(text, 'utf8') > maxBytes) {
    throw new Error(`Response body exceeded maximum allowed size (${maxBytes} bytes)`);
  }
  return text;
}

export class SubstackHttpClient {
  /**
   * @param {object} [options]
   * @param {typeof fetch} [options.fetchImpl]
   * @param {number} [options.timeoutMs]
   * @param {number} [options.maxRetries]
   * @param {number} [options.maxResponseBytes]
   * @param {number} [options.maxRedirects]
   * @param {number} [options.requestDelayMs]
   * @param {string} [options.userAgent]
   * @param {(ms: number) => Promise<void>} [options.sleep]
   * @param {object} [options.log]
   */
  constructor(options = {}) {
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
    this.maxResponseBytes = options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
    this.maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
    this.requestDelayMs = Math.max(0, Number(options.requestDelayMs ?? 0));
    this.userAgent = options.userAgent ?? DEFAULT_USER_AGENT;
    this.sleep = options.sleep ?? defaultSleep;
    this.log = options.log ? createSafeLogger(options.log) : silentLogger;
    this.stats = { requests: 0, retries: 0, redirects: 0, notFound: 0, errors: 0 };
  }

  /**
   * Perform a validated HTTPS GET request returning `{ ok, status, notFound, url, data }`.
   * Re-validates every redirect target via `validatePublicHttpsUrl`.
   *
   * @param {string} rawUrl
   * @param {{ headers?: Record<string, string>, timeoutMs?: number }} [options]
   */
  async getJson(rawUrl, options = {}) {
    let currentUrl = validatePublicHttpsUrl(rawUrl).toString();
    const timeoutMs = options.timeoutMs ?? this.timeoutMs;
    const headers = {
      Accept: 'application/json, text/plain, */*',
      'Accept-Language': 'en-US,en;q=0.9',
      'User-Agent': this.userAgent,
      ...(options.headers || {})
    };

    if (this.requestDelayMs > 0) {
      await this.sleep(this.requestDelayMs);
    }

    let attempt = 0;
    let redirects = 0;

    while (true) {
      this.stats.requests += 1;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(new Error(`Request timed out after ${timeoutMs}ms`)), timeoutMs);

      try {
        const res = await this.fetchImpl(currentUrl, {
          method: 'GET',
          headers,
          redirect: 'manual',
          signal: controller.signal
        });
        clearTimeout(timer);

        // Handle HTTP 3xx redirects safely by re-validating the target URL
        if (res.status >= 300 && res.status < 400) {
          const location = res.headers?.get?.('location');
          if (!location) {
            throw new Error(`HTTP ${res.status} redirect without Location header from ${currentUrl}`);
          }
          if (redirects >= this.maxRedirects) {
            throw new Error(`Exceeded maximum redirects (${this.maxRedirects}) for ${rawUrl}`);
          }
          const resolved = new URL(location, currentUrl).toString();
          currentUrl = validatePublicHttpsUrl(resolved).toString();
          redirects += 1;
          this.stats.redirects += 1;
          continue;
        }

        if (res.status === 404) {
          this.stats.notFound += 1;
          return { ok: false, status: 404, notFound: true, url: currentUrl, data: null };
        }

        // Retry on 429 Too Many Requests or 5xx Server Errors
        if (res.status === 429 || (res.status >= 500 && res.status <= 599)) {
          if (attempt < this.maxRetries) {
            attempt += 1;
            this.stats.retries += 1;
            const retryAfter = parseRetryAfterMs(res.headers?.get?.('retry-after'));
            const backoff = retryAfter ?? Math.min(8000, 400 * 2 ** (attempt - 1) + Math.floor(Math.random() * 150));
            this.log.warning(
              `[substack-http] HTTP ${res.status} from ${currentUrl} — retrying (${attempt}/${this.maxRetries}) in ${backoff}ms`
            );
            await this.sleep(backoff);
            continue;
          }
          this.stats.errors += 1;
          throw new Error(`HTTP ${res.status} from ${currentUrl} after ${attempt} retries`);
        }

        if (!res.ok) {
          this.stats.errors += 1;
          const errSnippet = await readBoundedText(res, 2048).catch(() => '');
          throw new Error(
            `HTTP ${res.status} from ${currentUrl}${errSnippet ? `: ${errSnippet.slice(0, 180)}` : ''}`
          );
        }

        const bodyText = await readBoundedText(res, this.maxResponseBytes);
        let data;
        try {
          data = JSON.parse(bodyText);
        } catch (parseErr) {
          this.stats.errors += 1;
          throw new Error(`Invalid JSON response from ${currentUrl}: ${parseErr.message}`);
        }

        return { ok: true, status: res.status, notFound: false, url: currentUrl, data };
      } catch (err) {
        clearTimeout(timer);
        if (err instanceof InputValidationError) throw err;

        const isRetryableNetwork =
          err?.name === 'AbortError' ||
          err?.name === 'TypeError' ||
          /timeout|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|fetch failed|socket/i.test(String(err?.message || ''));

        if (isRetryableNetwork && attempt < this.maxRetries) {
          attempt += 1;
          this.stats.retries += 1;
          const backoff = Math.min(8000, 400 * 2 ** (attempt - 1) + Math.floor(Math.random() * 150));
          this.log.warning(
            `[substack-http] transient error (${err?.message || err}) for ${currentUrl} — retrying (${attempt}/${this.maxRetries})`
          );
          await this.sleep(backoff);
          continue;
        }

        this.stats.errors += 1;
        throw err;
      }
    }
  }
}
