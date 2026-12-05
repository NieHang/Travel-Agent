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

it('renders self-arranged segments explicitly and counts zero hotel changes before the first hotel', () => {
  const daysZh = [
    { title: '第1天 | 东京浅草', stayRef: null },
    { title: '第2天 | 新宿', stayRef: null },
    { title: '第3天 | 大阪难波', stayRef: 'h1' },
    { title: '第4天 | 京都', stayRef: 'h1' },
    { title: '第5天 | 大阪城', stayRef: 'h1' },
    { title: '第6天 | 返程', stayRef: null },
  ];
  expect(copy('zh').staysLine([{ city: '大阪', checkIn: '2026-12-03', nights: 3, refs: ['h1'] }], {
    departureDate: '2026-12-01', returnDate: '2026-12-06', days: daysZh,
  })).toBe('**住宿**：东京（自理）2 晚 → 大阪 3 晚｜换 0 次酒店');

  expect(copy('en').staysLine([{ city: 'Osaka', checkIn: '2026-12-03', nights: 3, refs: ['h1'] }], {
    departureDate: '2026-12-01', returnDate: '2026-12-06', days: daysZh,
  })).toBe('**Stays**: Tokyo (own stay) 2 nights → Osaka 3 nights | 0 hotel changes');
});
