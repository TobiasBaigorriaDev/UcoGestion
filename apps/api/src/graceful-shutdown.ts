interface ShutdownLogger {
  info(context: Record<string, unknown>, message: string): void;
  error(context: Record<string, unknown>, message: string): void;
}

export interface ShutdownOptions {
  readonly closeApp: () => Promise<void>;
  readonly exit: (code: number) => void;
  readonly logger: ShutdownLogger;
  readonly stopTracing: () => Promise<void>;
  /** Must stay below the orchestrator grace period, which ends in SIGKILL. */
  readonly timeoutMs: number;
}

/** Drains HTTP and closes resources first; losing the last traces must never fail a shutdown. */
export function createShutdown(options: ShutdownOptions): () => Promise<void> {
  let running: Promise<void> | undefined;
  const run = async (): Promise<void> => {
    let code = 0;
    try {
      await withTimeout(options.closeApp(), options.timeoutMs);
    } catch (error) {
      code = 1;
      options.logger.error({ error_code: error instanceof Error ? error.name : 'UNKNOWN' }, 'application shutdown failed');
    }
    try {
      await withTimeout(options.stopTracing(), Math.min(options.timeoutMs, 3000));
    } catch {
      options.logger.error({ error_code: 'TRACE_FLUSH_FAILED' }, 'pending traces were not delivered');
    }
    options.logger.info({ exit_code: code }, 'application stopped');
    options.exit(code);
  };
  return () => (running ??= run());
}

async function withTimeout(operation: Promise<void>, timeoutMs: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([operation, new Promise<never>((_, reject) => {
      timer = setTimeout(() => { reject(new Error('Shutdown timed out.')); }, timeoutMs);
    })]);
  } finally { clearTimeout(timer); }
}
