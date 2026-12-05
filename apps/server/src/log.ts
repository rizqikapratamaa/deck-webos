import type { FastifyServerOptions } from 'fastify';

/**
 * Structured logging (ADR-0002). Requests are logged as method + path only: the query
 * string can carry WebSocket tickets and file paths, and no header is ever logged
 * (cookies, proxy secret, identity headers). Never log bodies, file contents or
 * terminal data.
 */
export function loggerOptions(level: string): FastifyServerOptions['logger'] {
  return {
    level,
    base: { app: 'deck' },
    redact: {
      paths: [
        'req.headers',
        'headers',
        'password',
        '*.password',
        'token',
        '*.token',
        'ticket',
        '*.ticket',
      ],
      censor: '[redacted]',
    },
    serializers: {
      req: (req: { method: string; url: string; id: string }) => ({
        id: req.id,
        method: req.method,
        path: req.url.split('?')[0],
      }),
      res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
    },
  };
}

/** Logger for code outside a request (startup, jobs, CLI). */
export interface Log {
  info(o: object, m?: string): void;
  warn(o: object, m?: string): void;
  error(o: object, m?: string): void;
}
