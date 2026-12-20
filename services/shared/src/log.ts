import { pino, type Logger } from 'pino';

export type { Logger };

/** JSON logs to stdout (journald / docker), level from LOG_LEVEL. */
export function createLogger(name: string, level = process.env.LOG_LEVEL ?? 'info'): Logger {
  return pino({ name, level, base: { svc: name }, timestamp: pino.stdTimeFunctions.isoTime });
}
