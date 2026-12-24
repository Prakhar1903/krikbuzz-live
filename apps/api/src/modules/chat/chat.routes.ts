import { Router, type RequestHandler } from 'express';
import { AppError } from '../../utils/errors.js';
import { parseChatHistoryQuery, postChatMessageSchema } from './chat.schemas.js';
import type { ChatService } from './chat.service.js';

export interface ChatRouterDeps {
  readonly chatService: ChatService;
  readonly authenticate: RequestHandler;
  readonly optionalAuthenticate: RequestHandler;
}

export function createChatRouter(deps: ChatRouterDeps): Router {
  const router = Router({ mergeParams: true });

  router.get('/', deps.optionalAuthenticate, async (req, res) => {
    const matchId = String(req.params.id ?? '').trim();
    if (!matchId) {
      throw new AppError(404, 'MATCH_NOT_FOUND', 'Match was not found.');
    }

    const query = parseChatHistoryQuery(req.query as Record<string, unknown>);
    const history = await deps.chatService.getHistory({
      matchId,
      limit: query.limit,
      before: query.before,
      since: query.since,
    });

    res.status(200).json(history);
  });

  router.post('/', deps.authenticate, async (req, res) => {
    const matchId = String(req.params.id ?? '').trim();
    if (!matchId) {
      throw new AppError(404, 'MATCH_NOT_FOUND', 'Match was not found.');
    }

    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication required.');
    }

    const body = postChatMessageSchema.parse(req.body);
    const result = await deps.chatService.sendMessage({
      matchId,
      userId: req.user.id,
      text: body.text,
      clientMessageId: body.clientMessageId,
    });

    res.status(result.idempotentReplay ? 200 : 201).json({
      message: result.message,
    });
  });

  return router;
}
