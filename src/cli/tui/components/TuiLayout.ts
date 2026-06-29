import { createTuiTheme } from '../TuiTheme.js';

export function section(title: string, lines: string[] = [], options: { color?: boolean } = {}): string[] {
  const theme = createTuiTheme(options);
  return [theme.heading(title), ...lines.map((line) => `  ${line}`)];
}

export function kv(label: string, value: string | number | undefined): string {
  return `${label}: ${value ?? '-'}`;
}

export function boundedList(lines: string[], options: { limit?: number; empty?: string } = {}): string[] {
  if (lines.length === 0) return [options.empty ?? 'none'];
  const limit = options.limit ?? lines.length;
  const visible = lines.slice(Math.max(0, lines.length - limit));
  const hidden = lines.length - visible.length;
  return hidden > 0 ? [`... ${hidden} earlier`, ...visible] : visible;
}

export function panel(title: string, body: string | string[], options: { color?: boolean } = {}): string {
  const theme = createTuiTheme(options);
  const lines = Array.isArray(body) ? body : body.split('\n');
  return [theme.heading(title), ...lines.map((line) => `  ${line}`)].join('\n');
}
