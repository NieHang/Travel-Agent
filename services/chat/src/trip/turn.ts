import { isDeepStrictEqual } from 'node:util';
import { ConflictException, HttpException, Inject, Injectable, Logger } from '@nestjs/common';
import { AIMessage, HumanMessage } from '@langchain/core/messages';
import type { Command, Component, Message, SendTurnRequest, TripStreamEvent, TripUIState, TurnTrace } from '@autix/contracts';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { toMessageContract } from '../conversations/conversations.service.js';
import { deriveTitle } from '../chat/derive-title.js';
import { errorName } from '../common/error-name.js';
import { ContextManager } from '../llm/context-manager.js';
import { coverImageLookup, loadLibrary, stopImageLookup } from '../knowledge/index.js';
import { CommandError, assertAllowed, reduce, uncheckedDestination } from './commands.js';
import { copy, lookupSubject } from './copy.js';
import { TRIP_LLM, type TripLlm } from './llm.js';
import { runEffect } from './effect.js';
import { readState, toDraftView, toTripView, type TripState } from './state.js';
import { describe, render, stageMessage } from './view.js';
import { lookupCount, TurnTraceBuilder } from './trace.js';

const library = loadLibrary();
const tripImages = { place: stopImageLookup(library.values()), cover: coverImageLookup(library.values()) };

export const DEFAULT_STALE_CLAIM_MS = 3 * 60_000;

/**
 * Settles an expired revision claim left behind by a crashed turn: clears the claim marker
 * under the conversation row lock and appends one error reply carrying active stage components.
 */
export async function settleStaleTripClaim(
  prisma: PrismaService,
  conversationId: string,
  now = new Date(),
  staleClaimMs = DEFAULT_STALE_CLAIM_MS,
): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const row = await tx.conversation.findUniqueOrThrow({
      where: { id: conversationId },
      select: { tripState: true, tripRevision: true, tripClaimedAt: true, tripClaimMessageId: true },
    });
    if (!row.tripClaimedAt || now.getTime() - row.tripClaimedAt.getTime() < staleClaimMs) return false;
    const claimedUser = row.tripClaimMessageId
      ? await tx.message.findUnique({ where: { id: row.tripClaimMessageId }, select: { id: true, createdAt: true } })
      : null;
    const at = new Date(Math.max(now.getTime(), (claimedUser?.createdAt.getTime() ?? 0) + 1));
    const settled = await tx.conversation.updateMany({
      where: {
        id: conversationId,
        tripRevision: row.tripRevision,
        tripClaimedAt: row.tripClaimedAt,
        tripClaimMessageId: row.tripClaimMessageId,
      },
      data: { tripClaimedAt: null, tripClaimMessageId: null, updatedAt: at },
    });
    if (settled.count !== 1) return false;
    const state = readState(row.tripState, row.tripRevision);
    await tx.message.create({
      data: {
        conversationId,
        role: 'ASSISTANT',
        content: '',
        status: 'error',
        replyToMessageId: claimedUser?.id ?? null,
        createdAt: at,
        metadata: { components: render(state, copy(state.locale)), revision: state.revision } as unknown as Prisma.InputJsonValue,
      },
    });
    return true;
  });
}

@Injectable()
export class TurnService {
  private readonly logger = new Logger(TurnService.name);
  /** Each conversation's model context, kept across turns. */
  private readonly contexts = new Map<string, ContextManager>();

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TRIP_LLM) private readonly llm: TripLlm,
  ) {}

  async getState(conversationId: string): Promise<TripUIState> {
    const state = await this.load(conversationId);
    return { revision: state.revision, trip: toTripView(state, tripImages), components: render(state, copy(state.locale)) };
  }

  /**
   * One turn. Everything before the first yield (revision check, stage check, claim) throws plain
   * HTTP errors, so the controller can still answer with JSON instead of SSE.
   */
  async *run(conversationId: string, request: SendTurnRequest, signal: AbortSignal): AsyncGenerator<TripStreamEvent> {
    const loaded = await this.load(conversationId);
    if (loaded.revision !== request.revision) throw new ConflictException('Trip state has changed');
    const state: TripState = { ...loaded, locale: request.locale ?? loaded.locale };
    try {
      assertAllowed(state, request.command);
    } catch (error) {
      if (error instanceof CommandError) throw new HttpException(error.message, error.status);
      throw error;
    }
    let text = '';
    const trace = new TurnTraceBuilder();
    // A turn gets a trace from its first LLM call on; pure button turns never make one.
    const understand = () => {
      if (!trace.started) trace.record({ type: 'phase', phase: 'understanding', at: new Date().toISOString() });
    };
    let turn:
      | { status: 'unclaimed' }
      | { status: 'preparing' | 'streaming'; userId: string; userCreatedAt: Date }
      | { status: 'saved' }
      | { status: 'settled'; message: Message } = { status: 'unclaimed' };
    let status: 'partial' | 'error' = 'partial';
    try {
      const user = await this.saveUserMessage(conversationId, describe(request.command, copy(state.locale), state), loaded, request.command);
      turn = { status: 'preparing', userId: user.id, userCreatedAt: user.createdAt };
      const context = await this.context(conversationId, user.id);
      const current = new HumanMessage(user.content);
      context.addMessage(current);
      yield { type: 'start', userMessage: toMessageContract(user) };
      turn = { status: 'streaming', userId: user.id, userCreatedAt: user.createdAt };

      // Compact before classifying, so every model call of this turn gets the compacted context.
      await context.maybeCompact(signal);
      // classify and respond add this turn's message themselves.
      const history = context.getMessages().filter((m) => m !== current);
      const command = request.command;
      if (command.type === 'message') understand();
      const classified =
        command.type === 'message' ? await this.llm.classify({ text: command.text, state, history }, signal) : undefined;
      const destination = uncheckedDestination(state, command, classified);
      if (destination) understand();
      const place = destination ? { destination, ...(await this.llm.locate(destination, signal)) } : undefined;
      const { state: next, effect } = reduce(state, command, classified, place);
      if (classified && !request.locale) next.locale = classified.locale;

      let reply: string | null = null;
      if (effect) {
        understand();
        const input = { text: command.type === 'message' ? command.text : null, state: next, history };
        // Loop events start with the stored results from earlier turns; trace only the lookups this turn makes.
        const lookups = new Set(next.toolResults.map((r) => r.callId));
        const events = runEffect(this.llm, effect, input, signal, (event) => {
          const at = new Date().toISOString();
          if (event.type === 'wiki_read') trace.record(event);
          if (event.type === 'grounding') trace.record({ ...event, at });
          if (event.type !== 'tool_results') return;
          // Loop events contain cumulative results; each call belongs in the trace only once.
          for (const result of event.results) {
            if (lookups.has(result.callId)) continue;
            lookups.add(result.callId);
            trace.record({ type: 'lookup', lookup: {
              tool: result.tool,
              subject: lookupSubject(result.tool, result.args, next.locale),
              at,
              ok: !result.isError,
              count: lookupCount(result.content),
            } });
          }
        });
        try {
          for (let step = await events.next(); ; step = await events.next()) {
            signal.throwIfAborted();
            if (step.done) {
              reply = step.value;
              break;
            }
            const event = step.value;
            if (event.type === 'status') trace.record({ type: 'phase', phase: event.phase, at: new Date().toISOString() });
            // Only chat text is kept as a partial reply; a half-written draft never lands in the chat.
            if (event.type === 'text') text += event.delta;
            if (event.type === 'status' && event.phase === 'searching') text = '';
            yield event.type === 'draft' ? { type: 'draft', trip: toDraftView(event.state, tripImages) } : event;
          }
        } finally {
          await events.return(null);
        }
      }
      signal.throwIfAborted();
      const c = copy(next.locale);
      const components = render(next, c);
      const message = await this.saveTurn(conversationId, next, reply ?? stageMessage(next, c, command), components, { id: user.id, createdAt: user.createdAt },
        trace.started ? trace.finish(new Date().toISOString()) : undefined);
      turn = { status: 'saved' };
      yield { type: 'done', message, components, trip: toTripView(next, tripImages) };
    } catch (error) {
      if (signal.aborted) return;
      status = 'error';
      if (turn.status !== 'streaming') throw error;
      this.logger.error(`Trip turn failed (${errorName(error)}) conversation=${conversationId}`);
    } finally {
      // Reached on abort, including when the consumer stops iterating: keep what was streamed.
      if (turn.status === 'preparing' || turn.status === 'streaming') {
        const message = await this.saveAssistant(conversationId, text, status, { id: turn.userId, createdAt: turn.userCreatedAt }, state,
          trace.started ? trace.finish(new Date().toISOString()) : undefined);
        turn = { status: 'settled', message };
      }
    }
    if (turn.status === 'settled') yield { type: 'error', code: 'MODEL_FAILED', message: turn.message };
  }

  private async load(conversationId: string): Promise<TripState> {
    const row = await this.prisma.conversation.findUniqueOrThrow({
      where: { id: conversationId },
      select: { tripState: true, tripRevision: true, tripClaimedAt: true, tripClaimMessageId: true },
    });
    if (row.tripClaimedAt && Date.now() - row.tripClaimedAt.getTime() >= DEFAULT_STALE_CLAIM_MS) {
      if (await settleStaleTripClaim(this.prisma, conversationId)) {
        this.contexts.delete(conversationId);
      }
    }
    return readState(row.tripState, row.tripRevision);
  }

  private async saveUserMessage(conversationId: string, content: string, loaded: TripState, command: Command) {
    // A failed user save must roll back the claim without creating an orphan assistant reply.
    return this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const claim = await tx.conversation.updateMany({
        where: { id: conversationId, tripRevision: loaded.revision },
        data: { tripRevision: { increment: 1 }, tripClaimedAt: now, tripClaimMessageId: null },
      });
      if (claim.count !== 1) throw new ConflictException('Trip state has changed');
      // A commit keeps the revision, so a turn that loaded while another turn held this revision
      // can still claim it after that turn saved. Re-read under the row lock the claim now holds.
      const row = await tx.conversation.findUniqueOrThrow({ where: { id: conversationId }, select: { tripState: true } });
      if (!isDeepStrictEqual(readState(row.tripState, loaded.revision), loaded)) throw new ConflictException('Trip state has changed');
      const user = await tx.message.create({ data: { conversationId, role: 'USER', content, metadata: { command } } });
      await tx.conversation.updateMany({ where: { id: conversationId }, data: { tripClaimMessageId: user.id } });
      await tx.conversation.updateMany({ where: { id: conversationId, title: '' }, data: { title: deriveTitle(content) } });
      return user;
    });
  }

  private async context(conversationId: string, excludeId: string): Promise<ContextManager> {
    const cached = this.contexts.get(conversationId);
    if (cached) {
      this.contexts.delete(conversationId);
      this.contexts.set(conversationId, cached);
      return cached;
    }
    const rows = await this.prisma.message.findMany({
      where: { conversationId, content: { not: '' }, id: { not: excludeId } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { role: true, content: true },
    });
    const context = new ContextManager(rows.map((m) => (m.role === 'USER' ? new HumanMessage(m.content) : new AIMessage(m.content))));
    this.contexts.set(conversationId, context);
    if (this.contexts.size > 200) {
      const oldest = this.contexts.keys().next().value;
      if (oldest !== undefined) this.contexts.delete(oldest);
    }
    return context;
  }

  /** Every saved assistant message goes into the context too, so it matches what a reload would build. */
  private remember(conversationId: string, content: string) {
    if (content) this.contexts.get(conversationId)?.addMessage(new AIMessage(content));
  }

  /** Assistant messages sort after their user message even within the same millisecond. */
  private after(userCreatedAt: Date): Date {
    return new Date(Math.max(Date.now(), userCreatedAt.getTime() + 1));
  }

  private async saveTurn(
    conversationId: string,
    next: TripState,
    content: string,
    components: Component[],
    user: { id: string; createdAt: Date },
    trace: TurnTrace | undefined,
  ): Promise<Message> {
    const at = this.after(user.createdAt);
    const row = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.conversation.updateMany({
        where: { id: conversationId, tripRevision: next.revision, tripClaimMessageId: user.id },
        data: { tripState: next as unknown as Prisma.InputJsonValue, tripClaimedAt: null, tripClaimMessageId: null, updatedAt: at },
      });
      if (updated.count !== 1) throw new ConflictException('Trip state has changed');
      return tx.message.create({
        data: {
          conversationId,
          role: 'ASSISTANT',
          content,
          status: 'complete',
          replyToMessageId: user.id,
          createdAt: at,
          metadata: { components, revision: next.revision, ...(trace ? { trace } : {}) } as unknown as Prisma.InputJsonValue,
        },
      });
    });
    this.remember(conversationId, content);
    return toMessageContract(row);
  }

  private async saveAssistant(
    conversationId: string,
    content: string,
    status: 'partial' | 'error',
    user: { id: string; createdAt: Date },
    state: TripState,
    trace: TurnTrace | undefined,
  ): Promise<Message> {
    const at = this.after(user.createdAt);
    const row = await this.prisma.$transaction(async (tx) => {
      // Lock the row while checking ownership so a new claim cannot precede these components.
      const owned = await tx.conversation.updateMany({
        where: { id: conversationId, tripRevision: state.revision + 1, tripClaimMessageId: user.id },
        data: { tripClaimedAt: null, tripClaimMessageId: null, updatedAt: at },
      });
      if (owned.count === 0) {
        const existing = await tx.message.findFirst({ where: { conversationId, replyToMessageId: user.id } });
        if (existing) return existing;
      }
      const metadata = owned.count === 1
        ? { components: render(state, copy(state.locale)), revision: state.revision + 1, ...(trace ? { trace } : {}) }
        : trace ? { trace } : undefined;
      return tx.message.create({
        data: { conversationId, role: 'ASSISTANT', content, status, replyToMessageId: user.id, createdAt: at, metadata: metadata as Prisma.InputJsonValue | undefined },
      });
    });
    this.remember(conversationId, content);
    return toMessageContract(row);
  }
}
