import { renderCapabilityPanel } from './components/CapabilityPanelComponent.js';
import { renderCommandPalette } from './components/CommandPaletteComponent.js';
import { renderDashboard, type DashboardInput } from './components/DashboardComponent.js';
import { renderTimeline } from './components/TimelineComponent.js';
import type { TuiTimelineItem } from './TuiTypes.js';

export function renderTuiDashboard(input: DashboardInput): string {
  return renderDashboard(input);
}

export function renderTuiPalette(): string {
  return renderCommandPalette();
}

export function renderTuiTimeline(items: TuiTimelineItem[], options: { limit?: number } = {}): string {
  return renderTimeline(items, options);
}

export function renderTuiPanel(input: { title: string; body: string; color?: boolean }): string {
  return renderCapabilityPanel(input);
}
