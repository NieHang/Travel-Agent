import { AIMessage, HumanMessage } from '@langchain/core/messages';
import { createLlmTotals, newTraceId, runWithTrace } from '../src/observability/trace-context.js';
import type { TripLlm } from '../src/trip/llm.js';
import { initialState } from '../src/trip/state.js';
import { gradeClassify } from './evaluators/classify.js';
import { gradeExtractDays } from './evaluators/extract-days.js';
import { parseDraft, stripStaysLine } from '../src/trip/itinerary.js';
import { failedItineraryScores, gradeItinerary } from './evaluators/itinerary.js';
import { gradeWiki } from './evaluators/wiki.js';
import { turn, type TurnOutput } from './turn.js';
import type { Entry, RunResult, Score, Suite } from './schemas.js';

export type ItemResult = RunResult['items'][number];

export async function executeItem(item: Entry, llm: TripLlm, geography?: (out: TurnOutput) => Promise<Score[]>): Promise<ItemResult> {
  const totals = createLlmTotals();
  return runWithTrace(newTraceId(), async () => {
    const started = performance.now();
    const signal = AbortSignal.timeout(180_000);
    const result = await runItem(item, llm, signal, geography).catch((error: unknown): ItemResult => {
      if (signal.aborted) throw error;
      return { id: item.id, category: item.category, output: null, error: error instanceof Error ? error.message : String(error), scores: failedScores(item) };
    });
    await totals.whenIdle();
    return { ...result, scores: [
      ...result.scores,
      { name: 'task_error', value: Number(result.output === null) },
      { name: 'cost_usd', value: totals.costUsd },
      { name: 'input_tokens', value: totals.inputTokens },
      { name: 'output_tokens', value: totals.outputTokens },
      { name: 'latency_ms', value: performance.now() - started },
    ] };
  }, totals);
}

async function runItem(item: Entry, llm: TripLlm, signal: AbortSignal, geography?: (out: TurnOutput) => Promise<Score[]>): Promise<ItemResult> {
  if ('must' in item) {
    const history = item.history.map((message) => message.role === 'user' ? new HumanMessage(message.text) : new AIMessage(message.text));
    const output = await turn(llm, initialState(0, item.locale), item.text, { history, signal });
    if (!geography) throw new Error('L3 requires a geography grader with an approved Google request budget');
    return { id: item.id, category: item.category, output, scores: [...gradeItinerary(item, output), ...gradeWiki(output), ...await geography(output)] };
  }
  if ('state' in item) {
    const state = { ...initialState(0, item.locale), ...item.state };
    const history = item.history.map((message) => message.role === 'user' ? new HumanMessage(message.text) : new AIMessage(message.text));
    const output = await llm.classify({ text: item.text, state, history }, signal);
    return { id: item.id, category: item.category, output, scores: gradeClassify(output, item.expected) };
  }
  const draft = parseDraft(item.draft, item.stays);
  const [days, brief] = await Promise.all([
    Promise.all(draft.days.map(async (day) => ({ ...day, stops: await llm.extractStops(day, item.locale, signal) }))),
    llm.extractBrief(stripStaysLine(draft.preamble), item.locale, signal),
  ]);
  return {
    id: item.id, category: item.category,
    output: {
      days: days.map((day) => ({ stops: day.stops.map(({ name, hours, closes, transit }) => ({ name, hours, closes, transit })), stayRef: day.stayRef })),
      brief,
    },
    scores: gradeExtractDays(days, item.expected, brief),
  };
}

// A failed task scores zero on every accuracy metric, so it still counts against the run. Rate metrics
// (patch_hallucination, leg_as_stop) have no meaningful value without an output and are left out.
function failedScores(item: Entry): Score[] {
  if ('must' in item) return failedItineraryScores(item);
  if ('state' in item)
    return [
      { name: 'intent_acc', value: 0 },
      { name: 'patch_exact', value: 0 },
      ...Object.keys(item.expected.patch).map((key) => ({ name: `patch_field_${key}`, value: 0 })),
      { name: 'clarify_match', value: 0 },
      ...(item.expected.revise !== undefined ? [{ name: 'revise_exact', value: 0 }] : []),
    ];
  const fields = (['hours', 'closes', 'transit'] as const).filter((field) =>
    item.expected.days.some((day) => day.stops.some((stop) => typeof stop !== 'string' && stop[field] !== undefined)),
  );
  return [
    ...['day_count_exact', 'stop_f1', 'stay_ref_acc', ...fields.map((field) => `${field}_acc`)].map((name) => ({ name, value: 0 })),
    ...(item.expected.brief ? [{ name: 'brief_tip_match', value: 0 }, { name: 'brief_todos_ok', value: 0 }] : []),
  ];
}

export function runName(suite: Suite, sha: string, dirty: boolean, tag: string | undefined, trial: number): string {
  return `${suite}@${sha}${dirty ? '-dirty' : ''}${tag ? `-${tag}` : ''}#${trial}`;
}
