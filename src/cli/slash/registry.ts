export const slashCommands = new Map<string, { mode: 'plan' | 'act' | 'chat'; description: string }>([
  ['plan', { mode: 'plan', description: 'Analyze and produce a plan without modifying files.' }],
  ['act', { mode: 'act', description: 'Execute the current or provided task.' }],
  ['debug', { mode: 'act', description: 'Debug a failing behavior or test.' }],
  ['review', { mode: 'plan', description: 'Review current diff.' }],
  ['test', { mode: 'act', description: 'Run tests and analyze failures.' }],
  ['commit', { mode: 'act', description: 'Generate or create a git commit.' }],
]);
