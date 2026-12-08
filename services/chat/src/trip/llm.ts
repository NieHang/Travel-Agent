import { HumanMessage, SystemMessage, type BaseMessage } from '@langchain/core/messages';
import { DynamicStructuredTool, type StructuredToolInterface, type ToolSchemaBase } from '@langchain/core/tools';
import type { BaseCallbackHandler } from '@langchain/core/callbacks/base';
import { TodoSchema, type Requirements, type Todo } from '@autix/contracts';
import { z } from 'zod';
import { loadLibrary, READ_WIKI, readerText, readWikiTool, tripDates, tripIsoDates } from '../knowledge/index.js';
import { createChatModel } from '../llm/model.factory.js';
import { ClassifiedSchema, PlaceSchema, type Classified, type EditTarget, type Place } from './commands.js';
import { StopSchema, dayText, renderPlan, type PlanDay, type Stop } from './itinerary.js';
import { knownJapanPlace, knownJapanSet, matchKnownJapanPlace } from './locate.js';
import {
  CLASSIFY_PROMPT,
  extractBriefPrompt,
  extractStopsPrompt,
  HOTEL_PLACE_RULE,
  LOCATE_PROMPT,
  matchedCityPages,
  systemPrompt,
  wikiEntries,
  type PromptTask,
} from './prompts.js';
import { MAX_CLARIFY_OPTIONS, MAX_TODOS, type Locale, type TripState } from './state.js';
import { MAX_TOOL_ROUNDS, editTools, showResultsTool, streamToolLoop, type LoopEvent, type StreamingModel } from './tool-loop.js';

export { CLASSIFY_PROMPT, extractStopsPrompt, knownJapanPlace, LOCATE_PROMPT };
export const TRIP_LLM = Symbol('TRIP_LLM');

export type LlmTask = PromptTask;
export type RespondInput = { text: string | null; state: TripState; history: BaseMessage[]; target?: EditTarget };

export interface McpToolSource {
  mcpManager: { getTools(): StructuredToolInterface[] };
}

export interface TripLlm {
  locate(destination: string, signal: AbortSignal): Promise<Place>;
  /** `history` is the conversation's context (see ContextManager), without this turn's message. */
  classify(input: { text: string; state: TripState; history: BaseMessage[] }, signal: AbortSignal): Promise<Classified>;
  /** For 'revise', `target` is the part of the draft the model may change. */
  respond(task: LlmTask, input: RespondInput, signal: AbortSignal): AsyncIterable<LoopEvent>;
  extractBrief(preamble: string, locale: Locale, signal: AbortSignal): Promise<{ tip: string | null; todos: Todo[] }>;
  /** The stops of one day of a draft, in order. */
  extractStops(day: Pick<PlanDay, 'title' | 'body'>, locale: Locale, signal: AbortSignal): Promise<Stop[]>;
}

const wiki = loadLibrary();
const cityPages = [...wiki.values()].filter(page => page.type === 'city');
const knownJapan = knownJapanSet(wiki.values());

function withHotelPlaceRule(tool: StructuredToolInterface): StructuredToolInterface {
  if (!tool.name.endsWith('searchHotels')) return tool;
  const rawSchema = tool.schema;
  const props = rawSchema && typeof rawSchema === 'object' && 'properties' in rawSchema && rawSchema.properties && typeof rawSchema.properties === 'object'
    ? (rawSchema.properties as Record<string, unknown>)
    : null;
  const place = props?.place && typeof props.place === 'object' ? (props.place as Record<string, unknown>) : null;
  const schema = (place
    ? { ...(rawSchema as Record<string, unknown>), properties: { ...props, place: { ...place, description: HOTEL_PLACE_RULE } } }
    : tool.schema) as ToolSchemaBase;
  const description = tool.description.includes(HOTEL_PLACE_RULE)
    ? tool.description
    : `${tool.description ? `${tool.description} ` : ''}${HOTEL_PLACE_RULE}`;
  const wrapped = new DynamicStructuredTool({
    name: tool.name,
    description,
    schema,
    func: async (args: Record<string, unknown>, _runManager, config) => tool.invoke(args, config),
  });
  const registered = 'callbacks' in tool ? tool.callbacks : undefined;
  if (Array.isArray(registered)) wrapped.callbacks = registered;
  return wrapped;
}

/** Nights between the trip dates; null until both are known. */
export function countNights({ departureDate, returnDate }: Requirements): number | null {
  if (!departureDate || !returnDate) return null;
  return Math.round((Date.parse(returnDate) - Date.parse(departureDate)) / 86_400_000);
}

const oneBased = (indices: number[]) => indices.map((i) => i + 1);

const contextMessage = (state: TripState, target?: EditTarget, includeToolResults = true, preloadedWiki?: string) =>
  new HumanMessage(
    JSON.stringify({
      serverContext: {
        stage: state.stage,
        requirements: state.requirements,
        nights: countNights(state.requirements),
        locale: state.locale,
        ...includeToolResults ? { toolResults: state.toolResults, tripDates: tripDates(state.requirements) } : {},
        ...preloadedWiki ? { preloadedWiki } : {},
        plan: renderPlan(state, state.locale, { numbered: true }),
        ...target ? { target: { days: oneBased(target.days), nights: oneBased(target.nights) } } : {},
      },
    }),
  );

const StopsSchema = z.object({ stops: z.array(StopSchema) });

// DeepSeek's strict mode does not hold maxItems either; extra clarify options failed the whole turn.
const ClassifyOutputSchema = ClassifiedSchema.extend({
  clarify: z.preprocess(
    (clarify) => (clarify && typeof clarify === 'object' && 'options' in clarify && Array.isArray(clarify.options)
      ? { ...clarify, options: clarify.options.slice(0, MAX_CLARIFY_OPTIONS) }
      : clarify),
    ClassifiedSchema.shape.clarify,
  ),
});

const BriefSchema = z.object({ tip: z.string().nullable(), todos: z.array(TodoSchema) });

export class ModelTripLlm implements TripLlm {
  constructor(
    private readonly mcp?: McpToolSource,
    private readonly options: { callbacks?: BaseCallbackHandler[]; today?: string } = {},
  ) {}

  private today(): string {
    return this.options.today ?? new Date().toISOString().slice(0, 10);
  }

  async classify(input: { text: string; state: TripState; history: BaseMessage[] }, signal: AbortSignal): Promise<Classified> {
    const output = await createChatModel({ operation: 'trip.classify', callbacks: this.options.callbacks })
      .withStructuredOutput(ClassifyOutputSchema, { name: 'classify', method: 'functionCalling', strict: true })
      .invoke([new SystemMessage(`${CLASSIFY_PROMPT}\nToday is ${this.today()}.`), ...input.history, contextMessage(input.state, undefined, false), new HumanMessage(input.text)], { signal, runName: 'trip.classify' });
    return ClassifyOutputSchema.parse(output);
  }

  async locate(destination: string, signal: AbortSignal): Promise<Place> {
    const fast = matchKnownJapanPlace(destination, knownJapan);
    if (fast) return fast;
    const output = await createChatModel({ operation: 'trip.locate', callbacks: this.options.callbacks })
      .withStructuredOutput(PlaceSchema, { name: 'locate', method: 'functionCalling', strict: true })
      .invoke([new SystemMessage(LOCATE_PROMPT), new HumanMessage(destination)], { signal, runName: 'trip.locate' });
    const place = PlaceSchema.parse(output);
    return { japan: place.japan?.trim() || null, outside: place.outside.map((name) => name.trim()).filter(Boolean) };
  }

  async *respond(task: LlmTask, input: RespondInput, signal: AbortSignal): AsyncIterable<LoopEvent> {
    const dates = tripIsoDates(input.state.requirements);
    const preloaded = task === 'itinerary' ? matchedCityPages(cityPages, input) : [];
    const tools = (this.mcp?.mcpManager.getTools() ?? [])
      .filter(tool => task !== 'itinerary' || tool.name.endsWith('searchHotels'))
      .map(withHotelPlaceRule);
    tools.push(readWikiTool(wiki, input.state.locale, dates, preloaded.map(p => p.id)));
    const bound = [...tools, showResultsTool, ...(task === 'revise' ? editTools : [])];
    const model = createChatModel({ operation: 'trip.respond', callbacks: this.options.callbacks }).bindTools(bound) as unknown as StreamingModel;
    const last = input.text ?? (task === 'itinerary' ? 'Write the itinerary draft now.' : '');
    const system = systemPrompt(task, input.state.locale, this.today(), wikiEntries(cityPages, input));
    const preloadedWiki = preloaded.length > 0
      ? preloaded.map(p => readerText(p, wiki, dates)).join('\n\n')
      : undefined;
    if (preloaded.length > 0) {
      yield {
        type: 'wiki_read',
        pages: preloaded.map(p => ({ id: p.id, title: input.state.locale === 'zh' ? p.names.zh : p.title })),
      };
    }
    yield* streamToolLoop(
      model,
      tools,
      [new SystemMessage(system), ...input.history, contextMessage(input.state, input.target, true, preloadedWiki), new HumanMessage(last)],
      input.state.toolResults,
      signal,
      MAX_TOOL_ROUNDS,
      new Set([READ_WIKI]),
      this.options.callbacks,
      {
        task,
        departureDate: input.state.requirements.departureDate,
        returnDate: input.state.requirements.returnDate,
      },
    );
  }

  async extractBrief(preamble: string, locale: Locale, signal: AbortSignal): Promise<{ tip: string | null; todos: Todo[] }> {
    const output = await createChatModel({ operation: 'trip.extract_brief', callbacks: this.options.callbacks })
      .withStructuredOutput(BriefSchema, { name: 'trip_brief', method: 'functionCalling', strict: true })
      .invoke([new SystemMessage(extractBriefPrompt(locale)), new HumanMessage(preamble)], { signal, runName: 'trip.extract_brief' });
    const { tip, todos } = BriefSchema.parse(output);
    return { tip, todos: todos.slice(0, MAX_TODOS) };
  }

  async extractStops(day: Pick<PlanDay, 'title' | 'body'>, locale: Locale, signal: AbortSignal): Promise<Stop[]> {
    const output = await createChatModel({ operation: 'trip.extract_stops', callbacks: this.options.callbacks })
      .withStructuredOutput(StopsSchema, { name: 'day_stops', method: 'functionCalling', strict: true })
      .invoke([new SystemMessage(extractStopsPrompt(locale)), new HumanMessage(dayText(day))], { signal, runName: 'trip.extract_stops' });
    const stops = StopsSchema.parse(output).stops.slice(0, 20);
    return stops.map((stop, i) => ({
      ...stop,
      // Final stop has no onward leg to a next stop on this day.
      transit: i === stops.length - 1 ? null : (stop.transit?.trim() || null),
    }));
  }
}
