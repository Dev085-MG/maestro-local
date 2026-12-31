import { logger } from '../shared/logger';

const IPC_TIMEOUT_MS = 30_000;

export function guardedHandler<Args extends unknown[], R>(
  channel: string,
  handler: (...args: Args) => R,
  timeoutMs: number | null = IPC_TIMEOUT_MS,
  validateSender?: (event: Args[0]) => boolean
) {
  return async (...args: Args) => {
    if (validateSender && !validateSender(args[0])) {
      logger.warn('Blocked IPC sender', { channel });
      throw new Error('Unauthorized IPC sender');
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    let timedOut = false;
    try {
      const result = Promise.resolve(handler(...args));
      if (timeoutMs === null) return await result;
      const observed = result.catch(err => {
        if (timedOut) logger.warn('IPC handler rejected after timeout', { channel, error: String(err) });
        throw err;
      });
      const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          timedOut = true;
          logger.warn('IPC handler timed out', { channel, timeoutMs });
          reject(new Error(`IPC handler '${channel}' timed out after ${timeoutMs} ms`));
        }, timeoutMs);
      });
      return await Promise.race([observed, deadline]);
    } catch (err) {
      if (!timedOut) {
        logger.error(`Unhandled exception in IPC handler '${channel}'`, {
          channel,
          error: err instanceof Error ? err.message : String(err),
          stack: err instanceof Error ? err.stack : undefined,
        });
      }
      throw err;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  };
}

export function guardedResultHandler<Args extends unknown[], R>(
  channel: string,
  handler: (...args: Args) => R,
  timeoutMs?: number | null,
  validateSender?: (event: Args[0]) => boolean
) {
  const invoke = guardedHandler(channel, handler, timeoutMs, validateSender);
  return async (...args: Args) => {
    try {
      return await invoke(...args);
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Internal error' };
    }
  };
}
