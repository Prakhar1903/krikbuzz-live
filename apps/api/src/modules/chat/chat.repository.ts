import type { Pool, PoolClient } from 'pg';
import type {
  ChatHistoryResponse,
  ChatMessageDbRow,
  PublicChatMessage,
} from './chat.types.js';

type Queryable = Pick<Pool | PoolClient, 'query'>;

export function mapChatRowToPublic(row: ChatMessageDbRow): PublicChatMessage {
  const chatSeq = Number(row.chat_seq);
  if (!Number.isSafeInteger(chatSeq) || chatSeq <= 0) {
    throw new Error(`Invalid chat_seq value: ${String(row.chat_seq)}`);
  }

  const createdAt =
    row.created_at instanceof Date
      ? row.created_at.toISOString()
      : new Date(row.created_at).toISOString();

  return {
    id: row.id,
    matchId: row.match_id,
    chatSeq,
    text: row.text,
    author: {
      id: row.user_id,
      name: row.author_name,
    },
    createdAt,
  };
}

export async function matchExists(db: Queryable, matchId: string): Promise<boolean> {
  const res = await db.query<{ id: string }>('SELECT id FROM matches WHERE id = $1', [matchId]);
  return res.rowCount !== null && res.rowCount > 0;
}

export async function getChatHighWaterSeq(
  db: Queryable,
  matchId: string,
): Promise<number | null> {
  const res = await db.query<{ last_chat_seq: string | number }>(
    `SELECT COALESCE(mcs.last_chat_seq, 0) AS last_chat_seq
     FROM matches m
     LEFT JOIN match_chat_state mcs ON mcs.match_id = m.id
     WHERE m.id = $1`,
    [matchId],
  );
  const row = res.rows[0];
  if (!row) return null;
  const seq = Number(row.last_chat_seq);
  if (!Number.isSafeInteger(seq) || seq < 0) {
    throw new Error(`Invalid last_chat_seq value: ${String(row.last_chat_seq)}`);
  }
  return seq;
}

export async function readChatMessagesInRange(
  db: Queryable,
  params: {
    readonly matchId: string;
    readonly afterSeq: number;
    readonly throughSeq: number;
    readonly limit: number;
  },
): Promise<PublicChatMessage[]> {
  if (params.throughSeq <= params.afterSeq || params.limit <= 0) {
    return [];
  }
  const res = await db.query<ChatMessageDbRow>(
    `SELECT cm.id, cm.match_id, cm.chat_seq, cm.user_id, u.name AS author_name,
            cm.text, cm.client_message_id, cm.created_at
     FROM chat_messages cm
     JOIN users u ON u.id = cm.user_id
     WHERE cm.match_id = $1
       AND cm.chat_seq > $2
       AND cm.chat_seq <= $3
     ORDER BY cm.chat_seq ASC
     LIMIT $4`,
    [params.matchId, params.afterSeq, params.throughSeq, params.limit],
  );
  return res.rows.map(mapChatRowToPublic);
}

export async function findMessageByClientMessageId(
  db: Queryable,
  matchId: string,
  userId: string,
  clientMessageId: string,
): Promise<{ readonly message: PublicChatMessage; readonly text: string } | null> {
  const res = await db.query<ChatMessageDbRow>(
    `SELECT cm.id, cm.match_id, cm.chat_seq, cm.user_id, u.name AS author_name,
            cm.text, cm.client_message_id, cm.created_at
     FROM chat_messages cm
     JOIN users u ON u.id = cm.user_id
     WHERE cm.match_id = $1 AND cm.user_id = $2 AND cm.client_message_id = $3`,
    [matchId, userId, clientMessageId],
  );
  const row = res.rows[0];
  if (!row) return null;
  return {
    message: mapChatRowToPublic(row),
    text: row.text,
  };
}

export async function insertAcceptedMessageInTransaction(
  client: PoolClient,
  params: {
    readonly matchId: string;
    readonly userId: string;
    readonly text: string;
    readonly clientMessageId?: string;
  },
): Promise<PublicChatMessage> {
  await client.query(
    `INSERT INTO match_chat_state (match_id, last_chat_seq)
     VALUES ($1, 0)
     ON CONFLICT (match_id) DO NOTHING`,
    [params.matchId],
  );

  // Row-level lock on match_chat_state only (never locks matches).
  const seqRes = await client.query<{ last_chat_seq: string | number }>(
    `UPDATE match_chat_state
     SET last_chat_seq = last_chat_seq + 1
     WHERE match_id = $1
     RETURNING last_chat_seq`,
    [params.matchId],
  );

  const nextSeq = Number(seqRes.rows[0]?.last_chat_seq);
  if (!Number.isSafeInteger(nextSeq) || nextSeq <= 0) {
    throw new Error('Failed to allocate chat sequence.');
  }

  const insertRes = await client.query<ChatMessageDbRow>(
    `WITH inserted AS (
       INSERT INTO chat_messages (match_id, chat_seq, user_id, text, client_message_id)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, match_id, chat_seq, user_id, text, client_message_id, created_at
     )
     SELECT i.id, i.match_id, i.chat_seq, i.user_id, u.name AS author_name,
            i.text, i.client_message_id, i.created_at
     FROM inserted i
     JOIN users u ON u.id = i.user_id`,
    [params.matchId, nextSeq, params.userId, params.text, params.clientMessageId ?? null],
  );

  const row = insertRes.rows[0];
  if (!row) {
    throw new Error('Failed to insert chat message.');
  }
  return mapChatRowToPublic(row);
}

export async function getChatHistory(
  pool: Pool,
  params: {
    readonly matchId: string;
    readonly limit: number;
    readonly before?: number;
    readonly since?: number;
  },
): Promise<ChatHistoryResponse | null> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');

    const exists = await matchExists(client, params.matchId);
    if (!exists) {
      await client.query('COMMIT');
      return null;
    }

    const stateRes = await client.query<{ last_chat_seq: string | number }>(
      'SELECT last_chat_seq FROM match_chat_state WHERE match_id = $1',
      [params.matchId],
    );
    const latestChatSeq = Number(stateRes.rows[0]?.last_chat_seq ?? 0);

    const fetchLimit = params.limit + 1;
    let messages: PublicChatMessage[] = [];
    let hasOlder = false;
    let hasNewer = false;

    if (params.since !== undefined) {
      const res = await client.query<ChatMessageDbRow>(
        `SELECT cm.id, cm.match_id, cm.chat_seq, cm.user_id, u.name AS author_name,
                cm.text, cm.client_message_id, cm.created_at
         FROM chat_messages cm
         JOIN users u ON u.id = cm.user_id
         WHERE cm.match_id = $1 AND cm.chat_seq > $2
         ORDER BY cm.chat_seq ASC
         LIMIT $3`,
        [params.matchId, params.since, fetchLimit],
      );
      hasNewer = res.rows.length > params.limit;
      const sliced = hasNewer ? res.rows.slice(0, params.limit) : res.rows;
      messages = sliced.map(mapChatRowToPublic);

      if (params.since > 0 && latestChatSeq > 0) {
        const olderCheck = await client.query<{ exists: boolean }>(
          'SELECT EXISTS(SELECT 1 FROM chat_messages WHERE match_id = $1 AND chat_seq <= $2) AS exists',
          [params.matchId, params.since],
        );
        hasOlder = Boolean(olderCheck.rows[0]?.exists);
      }
    } else if (params.before !== undefined) {
      const res = await client.query<ChatMessageDbRow>(
        `SELECT cm.id, cm.match_id, cm.chat_seq, cm.user_id, u.name AS author_name,
                cm.text, cm.client_message_id, cm.created_at
         FROM chat_messages cm
         JOIN users u ON u.id = cm.user_id
         WHERE cm.match_id = $1 AND cm.chat_seq < $2
         ORDER BY cm.chat_seq DESC
         LIMIT $3`,
        [params.matchId, params.before, fetchLimit],
      );
      hasOlder = res.rows.length > params.limit;
      const sliced = hasOlder ? res.rows.slice(0, params.limit) : res.rows;
      messages = sliced.reverse().map(mapChatRowToPublic);

      // Deleting an author can leave gaps below the allocated high-water mark.
      if (params.before <= latestChatSeq) {
        const newerCheck = await client.query<{ exists: boolean }>(
          'SELECT EXISTS(SELECT 1 FROM chat_messages WHERE match_id = $1 AND chat_seq >= $2) AS exists',
          [params.matchId, params.before],
        );
        hasNewer = Boolean(newerCheck.rows[0]?.exists);
      }
    } else {
      const res = await client.query<ChatMessageDbRow>(
        `SELECT cm.id, cm.match_id, cm.chat_seq, cm.user_id, u.name AS author_name,
                cm.text, cm.client_message_id, cm.created_at
         FROM chat_messages cm
         JOIN users u ON u.id = cm.user_id
         WHERE cm.match_id = $1
         ORDER BY cm.chat_seq DESC
         LIMIT $2`,
        [params.matchId, fetchLimit],
      );
      hasOlder = res.rows.length > params.limit;
      const sliced = hasOlder ? res.rows.slice(0, params.limit) : res.rows;
      messages = sliced.reverse().map(mapChatRowToPublic);
      hasNewer = false;
    }

    await client.query('COMMIT');

    return {
      matchId: params.matchId,
      messages,
      latestChatSeq,
      pagination: {
        hasOlder,
        hasNewer,
        oldestChatSeq: messages.length > 0 ? messages[0]!.chatSeq : null,
        newestChatSeq: messages.length > 0 ? messages[messages.length - 1]!.chatSeq : null,
      },
    };
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Ignore rollback error
    }
    throw error;
  } finally {
    client.release();
  }
}
