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

const isDev = process.env.MAESTRO_PRODUCTION !== 'true';

function formatLogEntry(level: string, msg: string, data?: any): string {
  const timestamp = new Date().toISOString();
  if (data) {
    return `[${timestamp}] [${level}] ${msg} ${JSON.stringify(data)}`;
  }
  return `[${timestamp}] [${level}] ${msg}`;
}

export const logger: Logger = {
  debug: (msg, data) => {
    if (isDev) {
      console.log(formatLogEntry('DEBUG', msg, data));
    }
  },
  info: (msg, data) => {
    console.log(formatLogEntry('INFO', msg, data));
  },
  warn: (msg, data) => {
    console.warn(formatLogEntry('WARN', msg, data));
  },
  error: (msg, data) => {
    console.error(formatLogEntry('ERROR', msg, data));
  },
};

export default logger;
