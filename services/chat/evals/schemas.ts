import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { RequirementsSchema, ResultGroupSchema, TodoSchema } from '@autix/contracts';
import { ClassifiedSchema } from '../src/trip/commands.js';
import { ClarifySchema, STAGES, TripStateSchema } from '../src/trip/state.js';
import { PlaceSchema } from '../src/trip/commands.js';
import { ToolResultSchema } from '../src/trip/results.js';

export const SuiteSchema = z.enum(['classify', 'extract-days', 'itinerary']);
export type Suite = z.infer<typeof SuiteSchema>;

const common = {
  id: z.string().min(1), category: z.string().min(1), locale: z.enum(['zh', 'en']),
  today: z.string().date(), note: z.string().optional(),
};

const tripStateShape = TripStateSchema.options[0].shape;

export const ClassifyEntrySchema = z.object({
  ...common,
  state: z.object({
    stage: z.enum(STAGES),
    requirements: RequirementsSchema,
    preamble: tripStateShape.preamble.optional(),
    days: tripStateShape.days.optional(),
    lodging: tripStateShape.lodging.optional(),
    stays: tripStateShape.stays.optional(),
  }).strict(),
  history: z.array(z.object({ role: z.enum(['user', 'assistant']), text: z.string() }).strict()),
  text: z.string().min(1),
  expected: z.object({
    intent: ClassifiedSchema.shape.intent,
    patch: z.object({
      destination: RequirementsSchema.shape.destination.unwrap().nullable(),
      tripType: RequirementsSchema.shape.tripType.unwrap().nullable(),
      departureDate: z.string().date().nullable(),
      returnDate: z.string().date().nullable(),
      travelers: RequirementsSchema.shape.travelers.unwrap().nullable(),
      preferences: RequirementsSchema.shape.preferences.unwrap().nullable(),
      budget: RequirementsSchema.shape.budget.unwrap().nullable(),
      budgetCurrency: RequirementsSchema.shape.budgetCurrency.unwrap().nullable(),
    }).partial().strict(),
    clarifyField: ClarifySchema.shape.field.nullable(),
    revise: ClassifiedSchema.shape.revise.optional(),
  }).strict(),
}).strict();
export type ClassifyEntry = z.infer<typeof ClassifyEntrySchema>;

const ExpectedStopSchema = z.object({
  name: z.string().min(1),
  hours: z.string().nullable().optional(),
  closes: z.string().nullable().optional(),
  transit: z.string().nullable().optional(),
}).strict();

const ExpectedBriefSchema = z.object({
  hasTip: z.boolean(),
  minTodos: z.number().int().nonnegative(),
  maxTodos: z.number().int().nonnegative(),
  requiredKinds: z.array(TodoSchema.shape.kind).optional(),
}).strict();

const ExtractDaysOutputSchema = z.object({
  days: z.array(z.object({
    stops: z.array(z.object({
      name: z.string(), hours: z.string().nullable(), closes: z.string().nullable(), transit: z.string().nullable(),
    }).strict()),
    stayRef: z.string().nullable(),
  }).strict()),
  brief: z.object({ tip: z.string().nullable(), todos: z.array(TodoSchema) }).strict(),
}).strict();

export const ExtractDaysEntrySchema = z.object({
  ...common, draft: z.string().min(1), stays: ResultGroupSchema.nullable(),
  expected: z.object({
    days: z.array(z.object({
      stops: z.array(z.union([z.string().min(1), ExpectedStopSchema])),
      stayRef: z.string().nullable(),
    }).strict()),
    brief: ExpectedBriefSchema.optional(),
  }).strict(),
}).strict();
export type ExtractDaysEntry = z.infer<typeof ExtractDaysEntrySchema>;
export const ItineraryEntrySchema = z.object({
  id: z.string().min(1), category: z.string().default('itinerary'), today: z.string().date(), locale: z.enum(['zh', 'en']),
  text: z.string().min(1), history: ClassifyEntrySchema.shape.history,
  expected: z.object({
    effect: z.enum(['itinerary', 'answer']).nullable(), nights: z.number().int().nonnegative(),
    budget: z.object({ amount: z.number().positive(), currency: z.string().length(3) }).strict().optional(),
    lodging: z.object({
      searchedNights: z.array(z.number().int().nonnegative()).optional(),
      splits: z.array(z.object({ city: z.string().min(1), nights: z.number().int().positive() }).strict()).optional(),
      requiredCities: z.array(z.string().min(1)).optional(),
      allowedCities: z.array(z.string().min(1)).optional(),
    }).strict().optional(),
  }).strict(), must: z.array(z.string()).min(1),
}).strict();
export type ItineraryEntry = z.infer<typeof ItineraryEntrySchema>;
export type Entry = ClassifyEntry | ExtractDaysEntry | ItineraryEntry;

export const TurnOutputSchema = z.object({
  classified: ClassifiedSchema, place: PlaceSchema.extend({ destination: z.string() }).optional(),
  next: TripStateSchema, effect: z.enum(['answer', 'itinerary', 'revise']).nullable(), draft: z.string(),
  reply: z.string().nullable().optional(),
  calls: z.array(z.string()),
  toolCalls: z.array(z.object({ name: z.string(), args: z.record(z.unknown()) })), toolResults: z.array(ToolResultSchema),
  // Result files from before the wiki metrics have no such field.
  roundsExhausted: z.boolean().default(false),
});

const ScoreSchema = z.object({ name: z.string(), value: z.number().finite(), comment: z.string().optional() });
export type Score = z.infer<typeof ScoreSchema>;

const result = {
  runName: z.string(), metadata: z.record(z.unknown()), experimentUrl: z.string().optional(),
  scores: z.array(ScoreSchema),
};
// A failed task (e.g. the model's structured output does not parse) keeps its item with a null output and the error.
const item = { id: z.string(), category: z.string(), scores: z.array(ScoreSchema), error: z.string().optional(), traceId: z.string().optional() };
export const ResultSchema = z.discriminatedUnion('suite', [
  z.object({ ...result, suite: z.literal('classify'), items: z.array(z.object({ ...item, output: ClassifiedSchema.nullable() })) }),
  z.object({ ...result, suite: z.literal('extract-days'), items: z.array(z.object({ ...item, output: ExtractDaysOutputSchema.nullable() })) }),
  z.object({ ...result, suite: z.literal('itinerary'), items: z.array(z.object({ ...item, output: TurnOutputSchema.nullable() })) }),
]);
export type RunResult = z.infer<typeof ResultSchema>;

export async function readDataset(suite: Suite): Promise<Entry[]> {
  const raw = await readFile(new URL(`./datasets/${suite}.jsonl`, import.meta.url), 'utf8');
  const schema = suite === 'classify' ? ClassifyEntrySchema : suite === 'itinerary' ? ItineraryEntrySchema : ExtractDaysEntrySchema;
  const entries = raw.split(/\r?\n/).filter((line) => line.trim()).map((line) => schema.parse(JSON.parse(line)));
  if (new Set(entries.map((entry) => entry.id)).size !== entries.length) throw new Error(`Duplicate ids in ${suite}`);
  return entries;
}
