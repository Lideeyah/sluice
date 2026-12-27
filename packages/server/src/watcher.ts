import type { Store } from "./store.js";
import type { VaultBookkeeper } from "./vault.js";
import type { Withdrawals } from "./withdrawals.js";

/**
 * Follows every open attempt until the ledger answers.
 *
 * It keeps nothing in memory: each pass reads the open attempts from the
 * database, so a restart continues where the last process stopped.
 */
export class Watcher {
  #timer: NodeJS.Timeout | undefined;
  #pass: Promise<void> | undefined;
  #stopped = true;

  constructor(
    private readonly store: Store,
    private readonly withdrawals: Withdrawals,
    private readonly vault: VaultBookkeeper,
    private readonly onError: (error: unknown) => void,
    private readonly intervalMs = 1_000,
  ) {}

  start(): void {
    this.#stopped = false;
    this.#schedule(0);
  }

  async stop(): Promise<void> {
    this.#stopped = true;
    clearTimeout(this.#timer);
    await this.#pass;
  }

  #schedule(delay: number): void {
    if (this.#stopped) return;
    this.#timer = setTimeout(() => {
      this.#pass = this.pass().finally(() => this.#schedule(this.intervalMs));
    }, delay);
  }

  async pass(): Promise<void> {
    for (const attempt of this.store.openAttempts()) {
      try {
        await this.withdrawals.settle(attempt);
      } catch (error) {
        this.onError(error);
      }
    }
    // Runs alongside: crediting the vault must not hold up confirmations.
    void this.vault.tick();
  }
}
