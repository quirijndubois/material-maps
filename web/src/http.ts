export class HttpError extends Error {
  constructor(readonly code: number, readonly body: string) {
    super(`HTTP ${code}`);
  }
}

/**
 * The response at [url], or an error. It gives up after [timeout] ms, or as soon as [signal]
 * is aborted, so a slow server doesn't keep a lookup going after it's no longer wanted.
 */
export async function httpFetch(url: string, timeout = 15_000, signal?: AbortSignal): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  const onAbort = () => controller.abort();
  signal?.addEventListener("abort", onAbort);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new HttpError(response.status, await response.text().catch(() => ""));
    return response;
  } catch (e) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    throw e;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

export const httpGet = async (url: string, timeout?: number, signal?: AbortSignal) =>
  (await httpFetch(url, timeout, signal)).text();

export const httpJson = async <T = any>(url: string, timeout?: number, signal?: AbortSignal): Promise<T> =>
  (await httpFetch(url, timeout, signal)).json();

export const httpBytes = async (url: string, timeout?: number, signal?: AbortSignal) =>
  new Uint8Array(await (await httpFetch(url, timeout, signal)).arrayBuffer());
