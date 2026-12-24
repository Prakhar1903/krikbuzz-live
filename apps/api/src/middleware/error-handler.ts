import type { NextFunction, Request, Response } from 'express';
import type { Logger } from 'pino';
import { ZodError } from 'zod';
import type { ApiErrorBody } from '@krikbuzz/shared';
import { AppError } from '../utils/errors.js';

export function notFoundHandler(_req: Request, res: Response): void {
  const body: ApiErrorBody = {
    error: {
      code: 'NOT_FOUND',
      message: 'The requested resource was not found.',
    },
  };
  res.status(404).json(body);
}

interface BodyParserSyntaxError extends SyntaxError {
  status?: number;
  type?: string;
}

export function createErrorHandler(logger: Logger) {
  return function errorHandler(
    error: unknown,
    _req: Request,
    res: Response,
    _next: NextFunction,
  ): void {
    if (error instanceof AppError) {
      if (error.headers) {
        for (const [headerName, headerValue] of Object.entries(error.headers)) {
          res.setHeader(headerName, headerValue);
        }
      }
      const body: ApiErrorBody = {
        error: {
          code: error.code,
          message: error.message,
          ...(error.details !== undefined ? { details: error.details } : {}),
        },
      };
      res.status(error.statusCode).json(body);
      return;
    }

    if (error instanceof ZodError) {
      const body: ApiErrorBody = {
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Request validation failed.',
          details: error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        },
      };
      res.status(400).json(body);
      return;
    }

    if (error instanceof SyntaxError) {
      const syntaxError = error as BodyParserSyntaxError;
      if (syntaxError.status === 400 && 'body' in syntaxError) {
        const body: ApiErrorBody = {
          error: {
            code: 'INVALID_JSON',
            message: 'Malformed JSON request body.',
          },
        };
        res.status(400).json(body);
        return;
      }
    }

    if (typeof error === 'object' && error !== null && 'type' in error) {
      const typedError = error as { type?: string; status?: number };
      if (typedError.type === 'entity.too.large' || typedError.status === 413) {
        const body: ApiErrorBody = {
          error: {
            code: 'PAYLOAD_TOO_LARGE',
            message: 'Request body exceeds the maximum allowed size.',
          },
        };
        res.status(413).json(body);
        return;
      }
    }

    logger.error({ err: error }, 'Unhandled application error');

    const body: ApiErrorBody = {
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: 'An unexpected error occurred.',
      },
    };
    res.status(500).json(body);
  };
}
