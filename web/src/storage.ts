/**
 * What the app keeps between visits, in this browser only. Storage can be unavailable (a
 * private window, blocked site data); then nothing is kept, and everything still works.
 */
export function load<T>(key: string, fallback: T): T {
  try {
    const text = localStorage.getItem(`mm-${key}`);
    return text == null ? fallback : (JSON.parse(text) as T);
  } catch {
    return fallback;
  }
}

export function save(key: string, value: unknown) {
  try {
    if (value === undefined || value === null) localStorage.removeItem(`mm-${key}`);
    else localStorage.setItem(`mm-${key}`, JSON.stringify(value));
  } catch {
    // Not kept, then.
  }
}
