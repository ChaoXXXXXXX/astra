import pc from 'picocolors';

export interface TuiTheme {
  color: boolean;
  accent(value: string): string;
  muted(value: string): string;
  success(value: string): string;
  warning(value: string): string;
  danger(value: string): string;
  heading(value: string): string;
}

export function createTuiTheme(options: { color?: boolean } = {}): TuiTheme {
  const color = Boolean(options.color);
  const colors = pc.createColors(color);
  const apply = (fn: (value: string) => string, value: string) => (color ? fn(value) : value);
  return {
    color,
    accent: (value) => apply(colors.cyan, value),
    muted: (value) => apply(colors.dim, value),
    success: (value) => apply(colors.green, value),
    warning: (value) => apply(colors.yellow, value),
    danger: (value) => apply(colors.red, value),
    heading: (value) => apply((input) => colors.bold(colors.cyan(input)), value),
  };
}
