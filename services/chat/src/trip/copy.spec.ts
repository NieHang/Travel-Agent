import { copy } from './copy.js';

const tokyo = { city: 'Tokyo', checkIn: '2026-12-05', nights: 3, refs: [] };
const osaka = { city: 'Osaka', checkIn: '2026-12-08', nights: 2, refs: [] };

it('renders overnight bases and hotel changes in each locale', () => {
  expect(copy('en').staysLine([tokyo, osaka])).toBe('**Stays**: Tokyo 3 nights → Osaka 2 nights | 1 hotel change');
  expect(copy('zh').staysLine([{ ...tokyo, city: '东京' }, { ...osaka, city: '大阪' }]))
    .toBe('**住宿**：东京 3 晚 → 大阪 2 晚｜换 1 次酒店');
});

it('renders a single night with zero hotel changes', () => {
  expect(copy('en').staysLine([{ ...tokyo, nights: 1 }])).toBe('**Stays**: Tokyo 1 night | 0 hotel changes');
  expect(copy('zh').staysLine([{ ...tokyo, city: '东京', nights: 1 }])).toBe('**住宿**：东京 1 晚｜换 0 次酒店');
});
