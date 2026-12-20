/**
 * The request window (P08 §3): one popup window for the whole queue. It is focused when it
 * exists, created otherwise; closing it rejects what is still pending.
 */
export interface WindowsLike {
  create(info: {
    url: string;
    type: 'popup';
    width: number;
    height: number;
    focused: boolean;
  }): Promise<{ id?: number } | undefined>;
  update(id: number, info: { focused: boolean }): Promise<unknown>;
  get(id: number): Promise<unknown>;
  onRemoved: { addListener(cb: (id: number) => void): void };
}

export const APPROVAL_SIZE = { width: 380, height: 640 } as const;

export class ApprovalWindow {
  private id: number | null = null;
  private opening: Promise<void> | null = null;
  private readonly closed = new Set<() => void>();

  constructor(
    private readonly windows: WindowsLike,
    private readonly url: string,
  ) {
    windows.onRemoved.addListener((id) => {
      if (id !== this.id) return;
      this.id = null;
      for (const cb of this.closed) cb();
    });
  }

  onClosed(cb: () => void): void {
    this.closed.add(cb);
  }

  async open(): Promise<void> {
    if (this.opening) return this.opening;
    this.opening = (async () => {
      if (this.id !== null) {
        try {
          await this.windows.get(this.id);
          await this.windows.update(this.id, { focused: true });
          return;
        } catch {
          this.id = null;
        }
      }
      const w = await this.windows.create({
        url: this.url,
        type: 'popup',
        focused: true,
        ...APPROVAL_SIZE,
      });
      this.id = w?.id ?? null;
    })().finally(() => {
      this.opening = null;
    });
    return this.opening;
  }
}
