export interface ShutdownableServer {
  close(callback?: (err?: Error) => void): unknown;
  closeIdleConnections?: () => void;
  closeAllConnections?: () => void;
}

export interface GracefulShutdownOptions {
  serviceName: string;
  gracePeriodMs?: number;
  onCleanup?: () => Promise<void> | void;
  exit?: (code: number) => void;
  log?: (message: string) => void;
  logError?: (message: string) => void;
}

export const DEFAULT_SHUTDOWN_GRACE_PERIOD_MS = 10_000;

/**
 * Creates an idempotent, bounded graceful-shutdown handler for an HTTP server.
 * Stops accepting new connections, closes idle keep-alive sockets, allows active
 * requests to finish within `gracePeriodMs`, and enforces a deadline across
 * both server closure and async cleanup.
 */
export function createGracefulShutdown(
  server: ShutdownableServer,
  options: GracefulShutdownOptions,
): (signal: string) => Promise<void> {
  const gracePeriodMs = options.gracePeriodMs ?? DEFAULT_SHUTDOWN_GRACE_PERIOD_MS;
  const exit = options.exit ?? ((code: number) => process.exit(code));
  const log = options.log ?? ((message: string) => console.log(message));
  const logError = options.logError ?? ((message: string) => console.error(message));

  let shuttingDown = false;
  let timedOut = false;
  let exited = false;
  let shutdownPromise: Promise<void> | null = null;

  return (signal: string): Promise<void> => {
    if (shuttingDown && shutdownPromise) {
      return shutdownPromise;
    }
    shuttingDown = true;
    log(`[${options.serviceName}] Received ${signal}, shutting down...`);

    shutdownPromise = new Promise<void>((resolve) => {
      const finish = (code: number): void => {
        if (!exited) {
          exited = true;
          exit(code);
        }
        resolve();
      };

      const deadlineTimer = setTimeout(() => {
        timedOut = true;
        logError(
          `[${options.serviceName}] Graceful shutdown timed out after ${gracePeriodMs}ms; forcing close`,
        );
        try {
          server.closeAllConnections?.();
        } catch {
          // Ignore errors while forcing connection closure
        }
        finish(1);
      }, gracePeriodMs);

      server.close((closeErr?: Error) => {
        void (async () => {
          if (timedOut || exited) {
            resolve();
            return;
          }

          let failed = Boolean(closeErr);
          if (closeErr) {
            logError(`[${options.serviceName}] Server close error (${closeErr.name})`);
          }

          if (options.onCleanup) {
            try {
              await options.onCleanup();
            } catch (cleanupErr) {
              failed = true;
              const errorType = cleanupErr instanceof Error ? cleanupErr.name : "UnknownError";
              logError(`[${options.serviceName}] Shutdown cleanup error (${errorType})`);
            }
          }

          clearTimeout(deadlineTimer);
          if (timedOut || exited) {
            resolve();
            return;
          }

          finish(failed ? 1 : 0);
        })();
      });

      server.closeIdleConnections?.();
    });

    return shutdownPromise;
  };
}
