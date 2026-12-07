import { ProviderError } from "./errors";
import type { QueueSettings } from "./settings";

export interface ProviderQueue {
  run<T>(tokens: number, signal: AbortSignal, work: () => Promise<T>): Promise<T>;
  defer(delayMs: number): Promise<void>;
}

type Pending = { tokens: number; start: () => void };
type Reservation = { at: number; tokens: number };

export class LocalProviderQueue implements ProviderQueue {
  private readonly pending: Pending[] = [];
  private reservations: Reservation[] = [];
  private inFlight = 0;
  private reservedTokens = 0;
  private blockedUntil = 0;
  private timer?: ReturnType<typeof setTimeout>;

  constructor(private readonly settings: QueueSettings, private readonly windowMs = 60_000) {}

  status() {
    return { pending: this.pending.length, inFlight: this.inFlight, cooldownMs: Math.max(0,this.blockedUntil-Date.now()) };
  }

  async defer(delayMs: number) {
    this.blockedUntil = Math.max(this.blockedUntil, Date.now() + delayMs);
    this.pump();
  }

  async run<T>(tokens: number, signal: AbortSignal, work: () => Promise<T>): Promise<T> {
    signal.throwIfAborted();
    if (!Number.isSafeInteger(tokens) || tokens < 1 || tokens > this.settings.tpm) {
      throw new ProviderError("invalid_request");
    }
    if (this.pending.length >= this.settings.maxPending) throw new ProviderError("queue_full");
    return new Promise<T>((resolve, reject) => {
      const entry: Pending = {
        tokens,
        start: () => {
          signal.removeEventListener("abort", abort);
          this.inFlight++;
          void Promise.resolve().then(() => {
            signal.throwIfAborted();
            return work();
          }).then(resolve, reject).finally(() => {
            this.inFlight--;
            this.pump();
          });
        },
      };
      const abort = () => {
        const index = this.pending.indexOf(entry);
        if (index >= 0) this.pending.splice(index, 1);
        reject(signal.reason);
        this.pump();
      };
      signal.addEventListener("abort", abort, { once: true });
      this.pending.push(entry);
      this.pump();
    });
  }

  private pump() {
    clearTimeout(this.timer);
    const now = Date.now();
    let expired = 0;
    for (const reservation of this.reservations) {
      if (reservation.at + this.windowMs > now) break;
      this.reservedTokens -= reservation.tokens;
      expired++;
    }
    if (expired) this.reservations = this.reservations.slice(expired);

    while (this.pending.length && this.inFlight < this.settings.concurrency) {
      const next = this.pending[0];
      const limited = this.reservations.length >= this.settings.rpm ||
        this.reservedTokens + next.tokens > this.settings.tpm;
      const availableAt = Math.max(this.blockedUntil, limited ? this.reservations[0].at + this.windowMs : now);
      if (availableAt > now) {
        this.timer = setTimeout(() => this.pump(), Math.min(availableAt - now, 2_147_483_647));
        return;
      }
      this.pending.shift();
      this.reservations.push({ at: now, tokens: next.tokens });
      this.reservedTokens += next.tokens;
      next.start();
    }
  }
}
