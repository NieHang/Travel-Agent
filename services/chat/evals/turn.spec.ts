import { HumanMessage } from '@langchain/core/messages';
import { FakeTripLlm } from '../src/trip/fake-llm.js';
import { initialState } from '../src/trip/state.js';
import { turn } from './turn.js';

it('passes history through classify and respond and records tool evidence', async () => {
  const llm = new FakeTripLlm();
  const classify = vi.spyOn(llm, 'classify');
  const respond = vi.spyOn(llm, 'respond').mockImplementation(async function* () {
    yield { type: 'text', delta: 'Checking...' };
    yield { type: 'discard_text' };
    yield { type: 'text', delta: 'Welcome' };
    yield { type: 'text', delta: ' back.' };
  });
  const history = [new HumanMessage('Earlier constraints')];
  const result = await turn(llm, initialState(0, 'en'), 'Hello', { history });
  expect(result.effect).toBe('answer');
  expect(result.draft).toBe('Welcome back.');
  expect(classify.mock.calls[0][0].history).toBe(history);
  expect(respond.mock.calls[0][1].history).toBe(history);
  expect(result.toolResults).toEqual([]);
  expect(result.toolCalls).toEqual([]);
});

it('keeps the final raw itinerary markdown for evaluators across a withdrawal', async () => {
  const llm = new FakeTripLlm();
  const state = initialState();
  state.requirements = { destination: '杭州', tripType: 'solo', departureDate: '2026-12-01', returnDate: '2026-12-02', travelers: 1 };
  vi.spyOn(llm, 'respond').mockImplementation(async function* () {
    yield { type: 'text', delta: 'Checking hotels' };
    yield { type: 'discard_text' };
    yield { type: 'text', delta: 'Overview: Two walks.\n**Day 1 | Park**\n- Walk\n' };
    yield { type: 'text', delta: '**Day 2 | River**\n- Walk' };
  });
  const result = await turn(llm, state, '杭州');
  expect(result.effect).toBe('itinerary');
  expect(result.draft).toBe('Overview: Two walks.\n**Day 1 | Park**\n- Walk\n**Day 2 | River**\n- Walk');
});
