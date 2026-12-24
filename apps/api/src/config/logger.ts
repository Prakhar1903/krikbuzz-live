import pino, { type Logger } from 'pino';

export function createLogger(level: string = 'info'): Logger {
  return pino({
    level,
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        'req.body.password',
        'req.body.adminPassword',
        'res.headers["set-cookie"]',
        'password',
        'password_hash',
        'passwordHash',
        'token',
        'authorization',
        'jwtSecret',
        'DATABASE_URL',
        'databaseUrl',
        'ADMIN_PASSWORD',
        'GEMINI_API_KEY',
        'geminiApiKey',
        'x-goog-api-key',
        'req.headers["x-goog-api-key"]',
      ],
      censor: '[REDACTED]',
    },
    base: {
      service: 'krikbuzz-api',
    },
  });
}
