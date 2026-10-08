/** A reply owns its cancellation scope; stopping it never aborts another input. */
export class InterpretationControl {
  private active?: { commandId: string; controller: AbortController; signal: AbortSignal };
  constructor(private readonly lifetime: AbortSignal) {}
  get signal() { return this.active?.signal ?? this.lifetime; }
  begin(commandId: string) {
    const controller = new AbortController(), signal = AbortSignal.any([this.lifetime, controller.signal]);
    const active = { commandId, controller, signal };
    this.active = active;
    return { signal, close: () => { if (this.active === active) this.active = undefined; } };
  }
  stop(commandId: string) { if (this.active?.commandId === commandId) this.active.controller.abort(new Error('The owner stopped this reply.')); }
}
