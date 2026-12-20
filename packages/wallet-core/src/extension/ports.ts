/**
 * The slice of `chrome.runtime.Port` the wallet uses, so the extension plumbing is testable
 * without a browser (tests pass in-memory port pairs).
 */
export interface PortSender {
  id?: string;
  url?: string;
  origin?: string;
  frameId?: number;
  tab?: { id?: number };
}

export interface PortLike {
  readonly name: string;
  readonly sender?: PortSender;
  postMessage(message: unknown): void;
  disconnect(): void;
  onMessage: {
    addListener(cb: (message: unknown) => void): void;
    removeListener(cb: (message: unknown) => void): void;
  };
  onDisconnect: { addListener(cb: () => void): void };
}

/** Two connected in-memory ports (tests, and same-context wiring). */
export function portPair(name: string, sender?: PortSender): [PortLike, PortLike] {
  const make = (s?: PortSender) => {
    const msg = new Set<(m: unknown) => void>();
    const disc = new Set<() => void>();
    return { msg, disc, sender: s };
  };
  const a = make();
  const b = make(sender);
  let open = true;
  const close = () => {
    if (!open) return;
    open = false;
    queueMicrotask(() => {
      for (const cb of a.disc) cb();
      for (const cb of b.disc) cb();
    });
  };
  const port = (self: ReturnType<typeof make>, other: ReturnType<typeof make>): PortLike => ({
    name,
    sender: self.sender,
    postMessage(m) {
      if (!open) throw new Error('Attempting to use a disconnected port object');
      const copy = structuredClone(m);
      queueMicrotask(() => {
        if (open) for (const cb of other.msg) cb(copy);
      });
    },
    disconnect: close,
    onMessage: {
      addListener: (cb) => self.msg.add(cb),
      removeListener: (cb) => self.msg.delete(cb),
    },
    onDisconnect: { addListener: (cb) => self.disc.add(cb) },
  });
  return [port(a, b), port(b, a)];
}
