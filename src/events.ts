type Handler = (payload: any) => void | Promise<void>;

/** Tiny in-process event bus so modules can react to each other without importing each other. */
export class EventBus {
  private handlers = new Map<string, Handler[]>();

  on(event: string, handler: Handler): void {
    const list = this.handlers.get(event) ?? [];
    list.push(handler);
    this.handlers.set(event, list);
  }

  /** Handlers run sequentially; a failing handler is logged (class only) and never breaks the emitter. */
  async emit(event: string, payload: unknown): Promise<void> {
    for (const h of this.handlers.get(event) ?? []) {
      try {
        await h(payload);
      } catch (err) {
        console.error(`[events] handler for ${event} failed: ${err instanceof Error ? err.name : "error"}`);
      }
    }
  }
}
