import type { TuiTimelineItem } from '../TuiTypes.js';
import { boundedList } from './TuiLayout.js';

export function renderTimeline(items: TuiTimelineItem[], options: { limit?: number } = {}): string {
  const lines = boundedList(
    items.map((item) => `${item.role}: ${item.text}`),
    { limit: options.limit ?? 20, empty: 'Timeline is empty.' },
  );
  return ['Timeline', ...lines.map((line) => `  ${line}`)].join('\n');
}
