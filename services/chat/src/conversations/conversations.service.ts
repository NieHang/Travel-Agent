import { Inject, Injectable } from '@nestjs/common';
import {
  MessageMetadataSchema,
  type Conversation,
  type Message,
  type MessageMetadata,
  type Page,
} from '@autix/contracts';
import { AppException } from '../common/app.exception.js';
import { decodeCursor, encodeCursor } from '../common/cursor.js';
import type {
  Conversation as ConversationRow,
  Message as MessageRow,
  Prisma,
} from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { DEFAULT_STALE_CLAIM_MS, settleStaleTripClaim } from '../trip/turn.js';

type ConversationSummary = Pick<ConversationRow, 'id' | 'title' | 'createdAt' | 'updatedAt'>;

function toConversationContract(row: ConversationSummary): Conversation {
  return {
    id: row.id,
    title: row.title,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function publicMetadata(raw: unknown): MessageMetadata | null {
  if (raw == null) return null;
  const parsed = MessageMetadataSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export function toMessageContract(row: MessageRow): Message {
  return {
    id: row.id,
    conversationId: row.conversationId,
    role: row.role,
    content: row.content,
    status: row.status,
    metadata: publicMetadata(row.metadata),
    replyToMessageId: row.replyToMessageId ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Prisma 的 contains 不转义 LIKE 通配符；Postgres 默认转义符是反斜杠。 */
function escapeLike(raw: string): string {
  return raw.replace(/[\\%_]/g, (c) => `\\${c}`);
}

@Injectable()
export class ConversationsService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async assertOwned(userId: string, id: string): Promise<void> {
    const row = await this.prisma.conversation.findFirst({
      where: { id, userId },
      select: { id: true },
    });
    if (!row) throw new AppException('CONVERSATION_NOT_FOUND', 404);
  }

  async list(
    userId: string,
    query: { cursor?: string; limit: number; q?: string },
  ): Promise<Page<Conversation>> {
    const where: Prisma.ConversationWhereInput = {
      userId,
      messages: { some: {} },
    };
    if (query.q)
      where.title = { contains: escapeLike(query.q), mode: 'insensitive' };
    if (query.cursor) {
      const { sortKey, id } = decodeCursor(query.cursor);
      where.AND = [
        {
          OR: [
            { updatedAt: { lt: sortKey } },
            { updatedAt: sortKey, id: { lt: id } },
          ],
        },
      ];
    }
    const rows = await this.prisma.conversation.findMany({
      where,
      select: { id: true, title: true, createdAt: true, updatedAt: true },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
    });
    const items = rows.slice(0, query.limit);
    const last = items[items.length - 1];
    return {
      items: items.map(toConversationContract),
      nextCursor:
        rows.length > query.limit && last
          ? encodeCursor(last.updatedAt, last.id)
          : null,
    };
  }

  async create(userId: string, title?: string): Promise<Conversation> {
    const row = await this.prisma.conversation.create({
      data: { userId, title: title ?? '' },
    });
    return toConversationContract(row);
  }

  async rename(
    userId: string,
    id: string,
    title: string,
  ): Promise<Conversation> {
    // 单条语句同时限定 id 与 userId，且不写 updatedAt：原生 SQL 绕过 @updatedAt 的自动刷新，
    // 也就不会用读到的旧值覆盖并发写入的新值。
    const rows = await this.prisma.$queryRaw<ConversationRow[]>`
      UPDATE "conversations" SET "title" = ${title}
      WHERE "id" = ${id} AND "userId" = ${userId}
      RETURNING "id", "userId", "title", "createdAt", "updatedAt"`;
    const row = rows[0];
    if (!row) throw new AppException('CONVERSATION_NOT_FOUND', 404);
    return toConversationContract(row);
  }

  async remove(userId: string, id: string): Promise<void> {
    const { count } = await this.prisma.conversation.deleteMany({ where: { id, userId } });
    if (count === 0) throw new AppException('CONVERSATION_NOT_FOUND', 404);
  }

  async listMessages(
    userId: string,
    id: string,
    query: { cursor?: string; limit: number },
  ): Promise<Page<Message>> {
    const owned = await this.prisma.conversation.findFirst({
      where: { id, userId },
      select: { id: true, tripClaimedAt: true },
    });
    if (!owned) throw new AppException('CONVERSATION_NOT_FOUND', 404);
    if (!query.cursor && owned.tripClaimedAt && Date.now() - owned.tripClaimedAt.getTime() >= DEFAULT_STALE_CLAIM_MS) {
      await settleStaleTripClaim(this.prisma, id);
    }
    const where: Prisma.MessageWhereInput = { conversationId: id };
    if (query.cursor) {
      const { sortKey, id: cursorId } = decodeCursor(query.cursor);
      where.AND = [
        {
          OR: [
            { createdAt: { lt: sortKey } },
            { createdAt: sortKey, id: { lt: cursorId } },
          ],
        },
      ];
    }
    const rows = await this.prisma.message.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
    });
    const items = rows.slice(0, query.limit);
    const last = items[items.length - 1];
    return {
      items: items.map(toMessageContract),
      nextCursor:
        rows.length > query.limit && last
          ? encodeCursor(last.createdAt, last.id)
          : null,
    };
  }
}
