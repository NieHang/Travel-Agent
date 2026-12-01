import { z } from 'zod';

const StaySchema = z.object({
  city: z.string().min(1),
  checkIn: z.string().date(),
  nights: z.number().int().positive(),
  refs: z.array(z.string()),
});
export const LodgingSchema = z.array(StaySchema);
export type Lodging = z.infer<typeof LodgingSchema>;

const SearchSchema = z.object({
  place: z.string().trim().min(1),
  checkInParam: z.object({ checkInDate: StaySchema.shape.checkIn, stayNights: StaySchema.shape.nights }),
});

export function recordHotelSearch(plan: Lodging | null, args: unknown) {
  const parsed = SearchSchema.safeParse(args);
  if (!parsed.success) return null;
  const { place, checkInParam: { checkInDate: checkIn, stayNights: nights } } = parsed.data;
  const known = (plan ?? []).find(stay => stay.checkIn === checkIn);
  // Retries may narrow the place to a neighborhood. The first search names the base.
  const city = known?.city ?? place.replace(/[,，、\s-]*(?:Japan|日本)$/i, '').trim();
  if (!city) return null;
  const stay = { city, nights, checkIn, refs: known?.refs ?? [] };
  const updated = [...(plan ?? []).filter(s => s.checkIn !== checkIn), stay].sort((a, b) => a.checkIn.localeCompare(b.checkIn));
  return { plan: updated, checkIn };
}

const DAY_MS = 86_400_000;
export function dateAfter(date: string, nights: number): string {
  return new Date(Date.parse(date) + nights * DAY_MS).toISOString().slice(0, 10);
}

export function coveringStay(plan: Lodging, date: string) {
  return plan.find(stay => stay.checkIn <= date && date < dateAfter(stay.checkIn, stay.nights));
}

export function lodgingNote(plan: Lodging, departureDate?: string | null): string {
  const start = Date.parse(departureDate ?? plan[0].checkIn);
  const dayOf = (date: string) => (Date.parse(date) - start) / DAY_MS + 1;
  const dates = plan.map(s => `${s.city}, check-in ${s.checkIn}, check-out ${dateAfter(s.checkIn, s.nights)}`);
  const ends = plan.map(s => {
    const days = Array.from({ length: s.nights }, (_, i) => `Day ${dayOf(s.checkIn) + i}`);
    return `${days.join(', ')} ${s.nights === 1 ? 'ends' : 'end'} in ${s.city}`;
  });
  const moves = plan.slice(1).flatMap((s, i) => {
    const prev = plan[i];
    if (prev.city === s.city || dateAfter(prev.checkIn, prev.nights) !== s.checkIn) return [];
    return [`Travel from ${prev.city} to ${s.city} on Day ${dayOf(s.checkIn)}, not on an earlier day.`];
  });
  return [
    `[Server note, not from the user] The stay plan is fixed: ${dates.join('; ')}.`,
    "The app writes the stays line above the Overview and every day's hotel.",
    'Do not state nights per city or the number of hotel changes anywhere.',
    `Where each day ends: ${ends.join('; ')}.`, ...moves,
    'A day trip to another city returns to the city that day ends in. Visit other cities only as day trips.',
  ].join(' ');
}

export function assignLodging(plan: Lodging, departureDate: string | null | undefined, named: (string | null)[]): (string | null)[] {
  const nights = named.map((_, i) => departureDate ? coveringStay(plan, dateAfter(departureDate, i)) : undefined);
  const winners = new Map<string, string | null>();
  for (const stay of plan) {
    const votes = new Map<string, number>();
    for (const [i, ref] of named.entries()) {
      if (nights[i] === stay && ref !== null) votes.set(ref, (votes.get(ref) ?? 0) + 1);
    }
    const [winner] = stay.refs.toSorted((a, b) => (votes.get(b) ?? 0) - (votes.get(a) ?? 0));
    winners.set(stay.checkIn, winner ?? null);
  }
  // A night no stay covers keeps what the model wrote: nothing when the user has their own place, and its own hotel
  // line when a search's dates were off by a day, which must not cost that night its hotel.
  return nights.map((stay, i) => stay ? winners.get(stay.checkIn) ?? null : named[i]);
}
