export interface SlashCommand {
  name: string;
  args: string;
}

export function parseSlashCommand(input: string): SlashCommand | undefined {
  const match = /^\/([A-Za-z0-9_-]+)\s*(.*)$/.exec(input.trim());
  if (!match) return undefined;
  return { name: match[1], args: match[2] };
}
