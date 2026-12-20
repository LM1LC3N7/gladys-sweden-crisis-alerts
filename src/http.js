// -----------------------------------------------------------------------------
// The only way out to the network: GET with the integration's own User-Agent,
// a deadline that covers the whole body, and a size bound checked while the
// body arrives (a huge answer is cut, never read whole). The fetch function
// is injected (tests run without network). The body of an error is never
// read beyond the bound, whatever its Content-Type.
// -----------------------------------------------------------------------------

import { MAX_BYTES, REQUEST_TIMEOUT, USER_AGENT } from './constants.js';

export class HttpError extends Error {
  constructor(code, message, { status, retryAfter } = {}) {
    super(message);
    this.name = 'HttpError';
    this.code = code; // 'status' | 'timeout' | 'too_large' | 'network' | 'parse' | 'stopped'
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

/** Retry-After in ms (seconds or an HTTP date), or undefined. */
export function retryAfterMs(value, nowMs) {
  if (typeof value !== 'string' || value.length > 64) return undefined;
  if (/^\d{1,7}$/.test(value.trim())) return Number(value.trim()) * 1000;
  const at = Date.parse(value);
  return Number.isFinite(at) ? Math.max(0, at - nowMs) : undefined;
}

/** The server clock (Date header) in ms, or undefined when absent or unreadable. */
export function serverDate(value) {
  if (typeof value !== 'string' || value.length > 64) return undefined;
  const at = Date.parse(value);
  return Number.isFinite(at) ? at : undefined;
}

/**
 * GET `url` -> `{ status, text, date }` (2xx), or throws an HttpError.
 * `signal` (the app's stop) cuts the request too.
 */
export async function getText(
  fetchImpl,
  url,
  {
    timeoutMs = REQUEST_TIMEOUT,
    maxBytes = MAX_BYTES,
    now = Date.now,
    timers = { setTimeout, clearTimeout },
    signal,
  } = {},
) {
  if (signal?.aborted) throw new HttpError('stopped', 'request cut');
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  signal?.addEventListener?.('abort', onAbort, { once: true });
  const timer = timers.setTimeout(() => controller.abort(), timeoutMs);
  try {
    let response;
    try {
      response = await fetchImpl(url, {
        method: 'GET',
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
        redirect: 'follow',
        signal: controller.signal,
      });
    } catch (err) {
      if (signal?.aborted) throw new HttpError('stopped', 'request cut');
      if (controller.signal.aborted) throw new HttpError('timeout', 'no answer in time');
      throw new HttpError('network', `network error (${err?.cause?.code ?? err?.name ?? 'error'})`);
    }
    const status = response.status;
    const header = (name) => response.headers?.get?.(name) ?? undefined;
    if (status < 200 || status >= 300) {
      const retryAfter = retryAfterMs(header('retry-after'), now());
      await response.body?.cancel?.().catch(() => {});
      throw new HttpError('status', `HTTP ${status}`, { status, retryAfter });
    }
    const length = Number(header('content-length'));
    if (Number.isFinite(length) && length > maxBytes) {
      await response.body?.cancel?.().catch(() => {});
      throw new HttpError('too_large', 'answer too large');
    }
    const reader = response.body?.getReader?.();
    if (!reader) throw new HttpError('parse', 'empty answer');
    const chunks = [];
    let size = 0;
    for (;;) {
      let part;
      try {
        part = await reader.read();
      } catch {
        if (signal?.aborted) throw new HttpError('stopped', 'request cut');
        if (controller.signal.aborted) throw new HttpError('timeout', 'answer cut by the deadline');
        throw new HttpError('network', 'answer cut');
      }
      if (part.done) break;
      size += part.value.byteLength;
      if (size > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new HttpError('too_large', 'answer too large');
      }
      chunks.push(part.value);
    }
    let text;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
    } catch {
      throw new HttpError('parse', 'answer is not UTF-8');
    }
    return { status, text, date: serverDate(header('date')) };
  } finally {
    timers.clearTimeout(timer);
    signal?.removeEventListener?.('abort', onAbort);
  }
}

/** GET and parse a JSON array (an HTML page, an object or an empty body is an error). */
export async function getJsonArray(fetchImpl, url, options) {
  const { text, date } = await getText(fetchImpl, url, options);
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new HttpError('parse', 'answer is not JSON');
  }
  if (!Array.isArray(data)) throw new HttpError('parse', 'answer is not a list');
  return { data, date };
}
