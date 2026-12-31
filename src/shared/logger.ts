/**
 * Structured logging utility for Maestro.
 * Provides consistent log levels (debug, info, warn, error) across main/renderer.
 */

export interface Logger {
  debug(msg: string, data?: any): void;
  info(msg: string, data?: any): void;
  warn(msg: string, data?: any): void;
  error(msg: string, data?: any): void;
}

type LogSink = (line: string) => void;
let sink: LogSink | null = null;

export function setLogSink(next: LogSink | null): void {
  sink = next;
}

const isDev = typeof process === 'undefined' || process.env.MAESTRO_PRODUCTION !== 'true';

function formatLogEntry(level: string, msg: string, data?: any): string {
  const timestamp = new Date().toISOString();
  if (data) {
    return `[${timestamp}] [${level}] ${msg} ${JSON.stringify(data)}`;
  }
  return `[${timestamp}] [${level}] ${msg}`;
}

function write(level: string, output: (line: string) => void, msg: string, data?: any): void {
  const line = formatLogEntry(level, msg, data);
  output(line);
  try {
    sink?.(line);
  } catch (err) {
    console.warn('Maestro log sink failed', err);
  }
}

export const logger: Logger = {
  debug: (msg, data) => {
    if (isDev) write('DEBUG', console.log, msg, data);
  },
  info: (msg, data) => write('INFO', console.log, msg, data),
  warn: (msg, data) => write('WARN', console.warn, msg, data),
  error: (msg, data) => write('ERROR', console.error, msg, data),
};

export default logger;
