import type { TuiPanelId, TuiSnapshot } from '../TuiTypes.js';
import { createTuiTheme } from '../TuiTheme.js';
import { kv, section } from './TuiLayout.js';

export interface DashboardInput {
  snapshot: TuiSnapshot;
  activePanel?: TuiPanelId;
  timelineSize?: number;
  lastCommand?: string;
  color?: boolean;
}

export function renderDashboard(input: DashboardInput): string {
  const theme = createTuiTheme({ color: input.color });
  const status = input.snapshot.sandbox === 'disabled' ? theme.warning('sandbox disabled') : theme.success(`sandbox ${input.snapshot.sandbox}`);
  return [
    theme.heading('Astra Dashboard'),
    `${theme.muted('Model:')} ${theme.accent(`${input.snapshot.provider}/${input.snapshot.model}`)}  ${status}`,
    '',
    ...section('Runtime', [
      kv('Workspace', input.snapshot.workspace),
      kv('Active session', input.snapshot.activeSessionId ?? 'none'),
    ], { color: input.color }),
    ...section('Capabilities', [
      kv('Sessions', input.snapshot.sessions),
      kv('MCP servers', input.snapshot.mcpServers),
      kv('Plugins', input.snapshot.plugins),
      kv('Active panel', input.activePanel ?? 'dashboard'),
      kv('Timeline items', input.timelineSize ?? 0),
      kv('Last command', input.lastCommand ?? '-'),
    ], { color: input.color }),
    theme.muted('Tab completes slash commands. Type /help or /palette for commands, /timeline for recent events, or describe the change you want.'),
  ].join('\n');
}
