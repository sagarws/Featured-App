/**
 * Terminal output kept per session while screens come and go, outside React
 * state (it changes many times a second). Bounded: the oldest output is
 * dropped first, cutting at a line break so escape sequences are not split
 * mid-line where possible.
 */

const MAX_CHARS = 400_000;
const buffers = new Map<string, string>();
const listeners = new Map<string, Set<(chunk: string) => void>>();

export const termOutput = {
  append(id: string, chunk: string) {
    let buf = (buffers.get(id) ?? '') + chunk;
    if (buf.length > MAX_CHARS) {
      const cut = buf.indexOf('\n', buf.length - MAX_CHARS);
      buf = buf.slice(cut >= 0 ? cut + 1 : buf.length - MAX_CHARS);
    }
    buffers.set(id, buf);
    listeners.get(id)?.forEach(l => l(chunk));
  },
  get: (id: string) => buffers.get(id) ?? '',
  clear(id: string) {
    buffers.set(id, '');
  },
  drop(id: string) {
    buffers.delete(id);
    listeners.delete(id);
  },
  subscribe(id: string, l: (chunk: string) => void): () => void {
    const set = listeners.get(id) ?? new Set();
    set.add(l);
    listeners.set(id, set);
    return () => set.delete(l);
  },
};
