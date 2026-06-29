import { panel } from './TuiLayout.js';

export function renderCapabilityPanel(input: { title: string; body: string; color?: boolean }): string {
  return panel(input.title, input.body || 'No data.', { color: input.color });
}
