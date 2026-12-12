/**
 * The link between the editor service and the single editor WebView page
 * (scripts/editor/page.js). Messages sent before the page is ready are queued.
 */

type Send = (msg: Record<string, unknown>) => void;

let send: Send | null = null;
let ready = false;
let queue: Record<string, unknown>[] = [];
let reqSeq = 0;
const pending = new Map<number, (v: string | null) => void>();

export const editorBridge = {
  attach(fn: Send) {
    send = fn;
    ready = false;
  },
  detach() {
    send = null;
    ready = false;
    queue = [];
    pending.forEach(r => r(null));
    pending.clear();
  },
  /** The page loaded (or reloaded after a WebView crash): replay the queue. */
  onReady() {
    ready = true;
    const q = queue;
    queue = [];
    q.forEach(m => send?.(m));
  },
  isAttached: () => !!send,
  post(msg: Record<string, unknown>) {
    if (send && ready) send(msg);
    else queue.push(msg);
  },
  /** Ask the page for a value (content / selection); resolves null if the page goes away. */
  request(msg: Record<string, unknown>, timeoutMs = 5000): Promise<string | null> {
    const req = ++reqSeq;
    return new Promise(resolve => {
      const timer = setTimeout(() => {
        pending.delete(req);
        resolve(null);
      }, timeoutMs);
      pending.set(req, v => {
        clearTimeout(timer);
        resolve(v);
      });
      editorBridge.post({ ...msg, req });
    });
  },
  resolve(req: number, value: string | null) {
    const r = pending.get(req);
    if (r) {
      pending.delete(req);
      r(value);
    }
  },
};
