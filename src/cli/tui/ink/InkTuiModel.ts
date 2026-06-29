import path from 'node:path';
import { homedir } from 'node:os';
import type { PermissionMode } from '../../../permission/PermissionPolicy.js';
import { renderMarkdown } from '../../ui/markdown.js';
import { completeTuiCommand, listTuiCommands } from '../TuiCommandCatalog.js';
import type { TuiPanelId, TuiSnapshot, TuiTimelineItem } from '../TuiTypes.js';

export interface InkHeaderModel {
  name: string;
  version: string;
  modelLine: string;
  workspaceLine: string;
  capabilityLine: string;
}

export interface InkTaskSummary {
  total: number;
  done: number;
  inProgress: number;
  open: number;
  activeTitle?: string;
}

export interface InkPanelModel {
  title: string;
  body: string;
  panel: TuiPanelId;
}

export interface InkCompletionOptions {
  subagentNames?: string[];
  filePaths?: string[];
}

export interface InkSlashCommandMenuItem {
  command: string;
  description: string;
  selected: boolean;
}

export interface InkInlineCompletionMenuItem {
  value: string;
  selected: boolean;
}

export interface InkBottomBarRowsInput {
  commandMenuItems: number;
  inlineCompletionItems: number;
  completionItems: number;
  isRunning: boolean;
  hasTrailingTaskLine: boolean;
}

export interface TimelineViewportLine {
  role: TuiTimelineItem['role'];
  text: string;
}

export interface InkMainLayout {
  timelineLimit: number;
  panelLimit: number;
  showRightPanel: boolean;
  rightPanelWidth: number;
  timelineWidth: number;
  columnGap: number;
}

export function buildInkHeader(snapshot: TuiSnapshot, version: string): InkHeaderModel {
  return {
    name: 'Astra',
    version,
    modelLine: `${snapshot.provider}/${snapshot.model} . API Usage Billing`,
    workspaceLine: displayWorkspace(snapshot.workspace),
    capabilityLine: `sandbox ${snapshot.sandbox} . sessions ${snapshot.sessions} . MCP ${snapshot.mcpServers} . plugins ${snapshot.plugins}`,
  };
}

export function formatInkHeaderLines(header: InkHeaderModel): [string, string] {
  return [`${header.name} v${header.version}  ${header.workspaceLine} . ${header.modelLine}`, header.capabilityLine];
}

export function buildDashboardPanel(snapshot: TuiSnapshot, activePanel: TuiPanelId, timelineSize: number): InkPanelModel {
  const sandboxAction = snapshot.sandbox === 'enforced' || snapshot.sandbox === 'enabled' ? '/sandbox status' : '/sandbox enable';
  return {
    panel: 'dashboard',
    title: 'Workspace',
    body: [
      'Current context:',
      `  Active panel: ${activePanel}`,
      `  Recent activity: ${timelineSize}`,
      `  Model: ${snapshot.provider}/${snapshot.model}`,
      `  Sandbox: ${snapshot.sandbox}`,
      `  Sessions: ${snapshot.sessions}`,
      `  MCP servers: ${snapshot.mcpServers}`,
      `  Plugins: ${snapshot.plugins}`,
      '',
      'Next actions:',
      `  Continue: ${snapshot.activeSessionId ? `/resume ${snapshot.activeSessionId}` : 'type a prompt or /plan <task>'}`,
      '  Undo: /undo preview, /undo',
      '  Stop: /stop or Ctrl+C',
      `  Sandbox: ${sandboxAction}`,
      '  Commands: /palette',
    ].join('\n'),
  };
}

export function buildPalettePanel(): InkPanelModel {
  const grouped = new Map<string, string[]>();
  for (const command of listTuiCommands()) {
    const items = grouped.get(command.group) ?? [];
    items.push(`${command.name}${command.args ? ` ${command.args}` : ''} - ${command.description}`);
    grouped.set(command.group, items);
  }
  const body = Array.from(grouped.entries())
    .flatMap(([group, items]) => [group, ...items.map((item) => `  ${item}`)])
    .join('\n');
  return { panel: 'palette', title: 'Command Palette', body };
}

export function completeInkInput(line: string, cycleIndex = 0, options: InkCompletionOptions = {}): { line: string; completions: string[]; selected?: string } {
  const mentionCompletion = completeMentionSelection(line, options);
  if (mentionCompletion.completions.length > 0) {
    const selected = mentionCompletion.completions[cycleIndex % mentionCompletion.completions.length];
    const nextLine = `${line.slice(0, mentionCompletion.replaceStart)}${selected}${line.slice(mentionCompletion.replaceEnd)}`;
    return { line: nextLine.endsWith(' ') ? nextLine : `${nextLine} `, completions: mentionCompletion.completions, selected };
  }

  const agentCompletion = completeAgentSelection(line, options.subagentNames ?? []);
  if (agentCompletion.completions.length > 0) {
    const selected = agentCompletion.completions[cycleIndex % agentCompletion.completions.length];
    const nextLine = `${line.slice(0, agentCompletion.replaceStart)}${selected}${line.slice(agentCompletion.replaceEnd)}`;
    return { line: nextLine.endsWith(' ') ? nextLine : `${nextLine} `, completions: agentCompletion.completions, selected };
  }

  const completions = completeTuiCommand(line);
  if (completions.length === 0) return { line, completions };
  const selected = completions[cycleIndex % completions.length];
  const leading = line.match(/^\s*/)?.[0] ?? '';
  const trimmed = line.trimStart();
  const firstToken = trimmed.split(/\s+/, 1)[0] || trimmed;
  const replaceLength = selected.includes(' ') ? trimmed.length : firstToken.length;
  const suffix = trimmed.slice(replaceLength);
  const nextLine = `${leading}${selected}${suffix ? suffix : ' '}`;
  return { line: nextLine, completions, selected };
}

export function resolveInkEnterAction(line: string, selectedIndex = 0): { action: 'accept' | 'submit'; line: string; selected?: string } {
  const completions = completeTuiCommand(line);
  if (completions.length === 0) return { action: 'submit', line };
  const completed = completeInkInput(line, selectedIndex);
  if (!completed.selected) return { action: 'submit', line };
  const completedLine = completed.line.trimEnd();
  if (isExpandableCommandAcceptance(line, completed.selected)) {
    return { action: 'accept', line: completedLine, selected: completed.selected };
  }
  return { action: 'submit', line: completedLine, selected: completed.selected };
}

export function shouldArrowKeyScrollTimeline(input: { input: string; menuItems: number; totalTimelineLines: number; timelineLimit: number }): boolean {
  return input.input.trim().length === 0 && input.menuItems === 0 && input.totalTimelineLines > input.timelineLimit;
}

export function formatThinkingStatus(startedAtMs: number, nowMs: number): string {
  return `Thinking for ${formatElapsedSeconds(nowMs - startedAtMs)}`;
}

export function calculateInkLayout(input: { rows: number; columns: number; activePanel: TuiPanelId; isRunning?: boolean; bottomRows?: number }): InkMainLayout {
  const rows = Math.max(1, Math.floor(input.rows));
  const columns = Math.max(24, Math.floor(input.columns));
  const headerRows = 2;
  const sectionBarRows = 1;
  const timelineChromeRows = 2;
  const bottomRows = Math.max(3, Math.floor(input.bottomRows ?? 5));
  const timelineLimit = Math.max(8, rows - headerRows - sectionBarRows - timelineChromeRows - bottomRows);
  const panelLimit = timelineLimit;
  const showRightPanel = input.activePanel !== 'timeline' && !input.isRunning;
  const rightPanelWidth = showRightPanel ? Math.max(32, Math.floor(columns * 0.36)) : 0;
  const columnGap = showRightPanel ? 2 : 0;
  const timelineWidth = showRightPanel ? Math.max(24, columns - rightPanelWidth - 6) : Math.max(24, columns - 4);
  return { timelineLimit, panelLimit, showRightPanel, rightPanelWidth, timelineWidth, columnGap };
}

export function calculateBottomBarRows(input: InkBottomBarRowsInput): number {
  const inputRows = 3;
  const statusRows = 1;
  const trailingRows = input.hasTrailingTaskLine ? 1 : 0;
  const commandMenuRows = input.commandMenuItems > 0 ? Math.max(1, Math.floor(input.commandMenuItems)) + 3 : 0;
  const inlineCompletionRows = input.commandMenuItems === 0 && input.inlineCompletionItems > 0 ? Math.max(1, Math.floor(input.inlineCompletionItems)) + 1 : 0;
  return inputRows + statusRows + trailingRows + commandMenuRows + inlineCompletionRows;
}

export function calculateTimelineContentRows(input: { visibleTimelineLines: number; timelineLimit: number; showRightPanel: boolean }): number {
  const chromeRows = 2;
  const timelineLimit = Math.max(1, Math.floor(input.timelineLimit));
  if (input.showRightPanel) return timelineLimit + chromeRows;
  const bodyRows = Math.min(timelineLimit, Math.max(1, Math.floor(input.visibleTimelineLines)));
  return bodyRows + chromeRows;
}

export function timelineBodyJustify(_visibleLineCount: number, _timelineLimit: number): 'flex-start' {
  void _visibleLineCount;
  void _timelineLimit;
  return 'flex-start';
}

export function calculateInputCursorPosition(input: {
  input: string;
  rows: number;
  columns: number;
  hasTrailingTaskLine: boolean;
  inputRow?: number;
}): { x: number; y: number } {
  const rows = Math.max(1, Math.floor(input.rows));
  const columns = Math.max(1, Math.floor(input.columns));
  const inputStartColumn = 3;
  const linesAfterInput = input.hasTrailingTaskLine ? 3 : 2;
  return {
    x: Math.min(columns - 1, inputStartColumn + terminalTextWidth(input.input)),
    y: Math.min(rows - 1, Math.max(0, input.inputRow ?? rows - linesAfterInput)),
  };
}

const permissionModeOrder: PermissionMode[] = ['ask', 'accept-edits', 'auto-sandbox', 'yolo'];

export function nextPermissionMode(mode: PermissionMode | undefined): PermissionMode {
  if (!mode) return 'ask';
  const current = permissionModeOrder.indexOf(mode);
  return permissionModeOrder[(current + 1) % permissionModeOrder.length] ?? 'ask';
}

export function shouldCyclePermissionMode(value: string, key: { tab?: boolean; shift?: boolean }): boolean {
  return Boolean((key.tab && key.shift) || value === '\u001b[Z');
}

export function previewInkCompletions(line: string, options: InkCompletionOptions = {}): string[] {
  const mentionCompletion = completeMentionSelection(line, options);
  if (mentionCompletion.completions.length > 0) return mentionCompletion.completions.slice(0, 6);
  const agentCompletion = completeAgentSelection(line, options.subagentNames ?? []);
  if (agentCompletion.completions.length > 0) return agentCompletion.completions.slice(0, 6);
  return completeTuiCommand(line).slice(0, 6);
}

export function buildSlashCommandMenu(line: string, limit = 7, selectedIndex = 0): InkSlashCommandMenuItem[] {
  const trimmed = line.trimStart();
  if (!trimmed.startsWith('/')) return [];
  const completions = completeTuiCommand(line);
  if (completions.length === 0) return [];
  const boundedLimit = Math.max(1, Math.floor(limit));
  const selected = normalizeIndex(selectedIndex, completions.length);
  const start = Math.min(Math.max(0, selected - boundedLimit + 1), Math.max(0, completions.length - boundedLimit));
  return completions.slice(start, start + boundedLimit).map((completion, index) => ({
      command: completion,
      description: describeSlashCompletion(completion),
      selected: start + index === selected,
    }));
}

export function buildInlineCompletionMenu(line: string, options: InkCompletionOptions = {}, limit = 7, selectedIndex = 0): InkInlineCompletionMenuItem[] {
  const completion = completeMentionSelection(line, options);
  if (completion.completions.length === 0) return [];
  const boundedLimit = Math.max(1, Math.floor(limit));
  const selected = normalizeIndex(selectedIndex, completion.completions.length);
  const start = Math.min(Math.max(0, selected - boundedLimit + 1), Math.max(0, completion.completions.length - boundedLimit));
  return completion.completions.slice(start, start + boundedLimit).map((value, index) => ({
    value,
    selected: start + index === selected,
  }));
}

export function buildInputRule(width: number): string {
  return '-'.repeat(Math.max(8, Math.floor(width)));
}

export function formatPermissionStatus(snapshot: Pick<TuiSnapshot, 'sandbox' | 'permissionMode'>): string {
  if (snapshot.permissionMode === 'accept-edits') return 'accept edits on';
  if (snapshot.permissionMode === 'auto-sandbox') return snapshot.sandbox === 'enforced' || snapshot.sandbox === 'enabled' ? 'auto sandbox on' : 'auto sandbox ready';
  if (snapshot.permissionMode === 'yolo') return 'full access';
  if (snapshot.permissionMode === 'ask') return 'ask approval';
  return `sandbox ${snapshot.sandbox}`;
}

export function parseSubagentProfileNames(report: string): string[] {
  const names: string[] = [];
  for (const rawLine of report.split(/\r?\n/)) {
    const [name, source] = rawLine.trim().split('\t');
    if (!name || name === 'Name' || name === 'Subagent Profiles') continue;
    if (source !== 'builtin' && source !== 'project') continue;
    if (/^[A-Za-z][A-Za-z0-9_-]*$/.test(name)) names.push(name);
  }
  return names;
}

export function parseTaskSummary(report: string): InkTaskSummary {
  const records: Array<{ status: string; title: string }> = [];
  for (const rawLine of report.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line === 'Tasks:' || line === 'Tasks: none') continue;
    const parts = line.split('\t');
    if (parts.length >= 6) {
      records.push({ status: parts[1] ?? '', title: parts.slice(5).join('\t').trim() });
      continue;
    }
    const last = records.at(-1);
    if (last) last.title = `${last.title} ${line}`.trim();
  }
  if (records.length === 0) return { total: 0, done: 0, inProgress: 0, open: 0 };

  let done = 0;
  let inProgress = 0;
  let open = 0;
  let activeTitle: string | undefined;
  for (const record of records) {
    const { status, title } = record;
    if (status === 'complete') done += 1;
    else if (status === 'running') {
      inProgress += 1;
      activeTitle ??= title;
    } else {
      open += 1;
      activeTitle ??= title;
    }
  }
  return { total: records.length, done, inProgress, open, activeTitle };
}

export function formatTaskSummary(summary: InkTaskSummary): string {
  return `${summary.total} tasks (${summary.done} done, ${summary.inProgress} in progress, ${summary.open} open)`;
}

export function formatActiveTaskTitle(title: string): string {
  return title.replace(/\s+/g, ' ').trim();
}

export function compactTimelineText(item: TuiTimelineItem): string {
  const prefix = item.role === 'user' ? '> ' : item.role === 'assistant' ? '' : item.role === 'event' ? eventTimelinePrefix(item.text) : '# ';
  const text = item.role === 'assistant' ? renderMarkdown(item.text) : item.text;
  const normalized = text.replace(/\r\n/g, '\n').trim();
  if (!prefix || !normalized.includes('\n')) return `${prefix}${normalized}`;
  const lines = normalized.split('\n');
  return [`${prefix}${lines[0] ?? ''}`, ...lines.slice(1)].join('\n');
}

function eventTimelinePrefix(text: string): string {
  return text.startsWith('Thinking for ') || text.startsWith('Thought for ') ? '' : '- ';
}

function formatElapsedSeconds(elapsedMs: number): string {
  return `${Math.max(1, Math.round(elapsedMs / 1000))}s`;
}

export function clampTimelineScrollOffset(offset: number, totalItems: number, limit: number): number {
  const maxOffset = Math.max(0, totalItems - Math.max(1, limit));
  return Math.min(maxOffset, Math.max(0, Math.floor(offset)));
}

export function visibleTimelineWindow(items: TuiTimelineItem[], limit: number, scrollOffset: number): TuiTimelineItem[] {
  const boundedLimit = Math.max(1, Math.floor(limit));
  const offset = clampTimelineScrollOffset(scrollOffset, items.length, boundedLimit);
  const end = Math.max(0, items.length - offset);
  const start = Math.max(0, end - boundedLimit);
  return items.slice(start, end);
}

export function renderTimelineViewportLines(
  items: TuiTimelineItem[],
  limit: number,
  scrollOffset: number,
  width: number,
): TimelineViewportLine[] {
  const lines = items.flatMap((item) =>
    wrapTimelineText(compactTimelineText(item), width).map((text) => ({
      role: item.role,
      text,
    })),
  );
  const boundedLimit = Math.max(1, Math.floor(limit));
  const offset = clampTimelineScrollOffset(scrollOffset, lines.length, boundedLimit);
  const end = Math.max(0, lines.length - offset);
  const start = Math.max(0, end - boundedLimit);
  return lines.slice(start, end);
}

export function countTimelineViewportLines(items: TuiTimelineItem[], width: number): number {
  return items.reduce((total, item) => total + wrapTimelineText(compactTimelineText(item), width).length, 0);
}

export function renderPanelViewportLines(body: string, limit: number, width: number): string[] {
  const boundedLimit = Math.max(1, Math.floor(limit));
  const lines = body.split(/\r?\n/).flatMap((line) => wrapTerminalText(line, width, { normalizeWhitespace: false }));
  return (lines.length ? lines : ['']).slice(0, boundedLimit);
}

export type TimelineScrollAction = 'page-up' | 'page-down' | 'top' | 'bottom' | 'wheel-up' | 'wheel-down';

export function adjustTimelineScrollOffset(
  currentOffset: number,
  action: TimelineScrollAction,
  totalItems: number,
  limit: number,
): number {
  const page = Math.max(1, Math.floor(limit));
  if (action === 'top') return clampTimelineScrollOffset(Number.MAX_SAFE_INTEGER, totalItems, page);
  if (action === 'bottom') return 0;
  const wheelStep = 3;
  const delta = action === 'page-up' ? page : action === 'page-down' ? -page : action === 'wheel-up' ? wheelStep : -wheelStep;
  return clampTimelineScrollOffset(currentOffset + delta, totalItems, page);
}

export const enableMouseTrackingSequence = '\u001b[?1000h\u001b[?1002h\u001b[?1006h\u001b[?1007h';
export const disableMouseTrackingSequence = '\u001b[?1000l\u001b[?1002l\u001b[?1006l\u001b[?1007l';

export type MouseWheelDirection = 'wheel-up' | 'wheel-down';
export type SgrMouseEventKind = 'press' | 'release' | 'drag' | 'wheel-up' | 'wheel-down';
export interface SgrMouseEvent {
  kind: SgrMouseEventKind;
  x: number;
  y: number;
}

const sgrMouseEventPattern = /(?:\u001b)?\[<(\d+);(\d+);(\d+)([Mm])/;
const sgrMouseEventGlobalPattern = /(?:\u001b)?\[<(\d+);(\d+);(\d+)([Mm])/g;
const x10MouseEventGlobalPattern = /(?:\u001b)?\[M([\s\S])([\s\S])([\s\S])/g;
const alternateScrollCursorPattern = /\u001b(?:\[|O)([AB])/g;

export function parseSgrMouseWheel(input: string): MouseWheelDirection | undefined {
  const event = parseSgrMouseEvent(input);
  if (event?.kind === 'wheel-up' || event?.kind === 'wheel-down') return event.kind;
  return undefined;
}

export function parseSgrMouseEvent(input: string): SgrMouseEvent | undefined {
  const match = sgrMouseEventPattern.exec(input);
  return match ? parseSgrMouseMatch(match) : undefined;
}

export function parseSgrMouseEvents(input: string): SgrMouseEvent[] {
  const events: SgrMouseEvent[] = [];
  for (const match of input.matchAll(sgrMouseEventGlobalPattern)) {
    const event = parseSgrMouseMatch(match);
    if (event) events.push(event);
  }
  return events;
}

export function parseTerminalScrollActions(input: string): MouseWheelDirection[] {
  const sgrScrolls = parseSgrMouseEvents(input).flatMap((event) => (event.kind === 'wheel-up' || event.kind === 'wheel-down' ? [event.kind] : []));
  const x10Scrolls = parseX10MouseScrollActions(input);
  const alternateScrolls = parseAlternateScrollCursorActions(input);
  return [...sgrScrolls, ...x10Scrolls, ...alternateScrolls];
}

function parseSgrMouseMatch(match: RegExpMatchArray): SgrMouseEvent | undefined {
  const button = Number(match[1]);
  const x = Number(match[2]);
  const y = Number(match[3]);
  const suffix = match[4];
  if (!Number.isFinite(button) || !Number.isFinite(x) || !Number.isFinite(y)) return undefined;
  if (suffix === 'm') return { kind: 'release', x, y };
  if ((button & 64) === 64) return { kind: (button & 1) === 1 ? 'wheel-down' : 'wheel-up', x, y };
  if ((button & 32) === 32) return { kind: 'drag', x, y };
  return { kind: 'press', x, y };
}

function parseX10MouseScrollActions(input: string): MouseWheelDirection[] {
  const actions: MouseWheelDirection[] = [];
  for (const match of input.matchAll(x10MouseEventGlobalPattern)) {
    const button = (match[1]?.charCodeAt(0) ?? 0) - 32;
    if (!Number.isFinite(button)) continue;
    if ((button & 64) === 64) actions.push((button & 1) === 1 ? 'wheel-down' : 'wheel-up');
  }
  return actions;
}

function parseAlternateScrollCursorActions(input: string): MouseWheelDirection[] {
  const actions: MouseWheelDirection[] = [];
  for (const match of input.matchAll(alternateScrollCursorPattern)) {
    if (match[1] === 'A') actions.push('wheel-up');
    if (match[1] === 'B') actions.push('wheel-down');
  }
  return actions.length > 1 ? actions : [];
}

export function isSgrMouseEvent(input: string): boolean {
  return sgrMouseEventPattern.test(input);
}

export function shouldAutoRefreshPanel(panel: TuiPanelId): boolean {
  return panel === 'agents' || panel === 'tasks';
}

function wrapTimelineText(text: string, width: number): string[] {
  return wrapTerminalText(text, width, { normalizeWhitespace: false });
}

function describeSlashCompletion(completion: string): string {
  const firstToken = completion.split(/\s+/, 1)[0] ?? completion;
  const entry = listTuiCommands().find((command) => command.name === firstToken);
  if (!entry) return '';
  if (completion === entry.name) return entry.description;
  return `${entry.description}: ${completion.slice(entry.name.length).trim()}`;
}

function isExpandableCommandAcceptance(line: string, selected: string): boolean {
  const normalizedLine = line.trim();
  if (normalizedLine === selected) return false;
  if (!selected.startsWith('/') || selected.includes(' ')) return false;
  return completeTuiCommand(selected).some((completion) => completion.startsWith(`${selected} `));
}

function normalizeIndex(index: number, length: number): number {
  if (length <= 0) return 0;
  return ((Math.floor(index) % length) + length) % length;
}

function wrapTerminalText(text: string, width: number, options: { normalizeWhitespace: boolean }): string[] {
  const normalized = options.normalizeWhitespace ? text.replace(/\s+/g, ' ').trim() : text.replace(/\t/g, '    ').trimEnd();
  const maxWidth = Math.max(8, Math.floor(width));
  if (!normalized) return [''];
  const lines: string[] = [];
  for (const segment of normalized.split(/\r?\n/)) {
    const leadingSpace = options.normalizeWhitespace ? '' : (segment.match(/^\s*/)?.[0] ?? '');
    let current = leadingSpace;
    let currentWidth = terminalTextWidth(current);
    for (const word of segment.trim().split(/\s+/)) {
      if (!word) continue;
      const wordWidth = terminalTextWidth(word);
      if (!current) {
        if (wordWidth <= maxWidth) {
          current = word;
          currentWidth = wordWidth;
          continue;
        }
        const chunks = chunkWordByCells(word, maxWidth);
        lines.push(...chunks.slice(0, -1));
        current = chunks.at(-1) ?? '';
        currentWidth = terminalTextWidth(current);
        continue;
      }
      const joiner = current.trim() ? ' ' : '';
      const joinerWidth = joiner ? 1 : 0;
      if (currentWidth + joinerWidth + wordWidth <= maxWidth) {
        current = `${current}${joiner}${word}`;
        currentWidth += joinerWidth + wordWidth;
        continue;
      }
      if (current.trim()) lines.push(current);
      if (wordWidth <= maxWidth) {
        current = word;
        currentWidth = wordWidth;
      } else {
        const chunks = chunkWordByCells(word, maxWidth);
        lines.push(...chunks.slice(0, -1));
        current = chunks.at(-1) ?? '';
        currentWidth = terminalTextWidth(current);
      }
    }
    if (current.trim() || !segment.trim()) lines.push(current);
  }
  return lines.length ? lines : [''];
}

function chunkWordByCells(word: string, width: number): string[] {
  const maxWidth = Math.max(1, Math.floor(width));
  const chunks: string[] = [];
  let current = '';
  let currentWidth = 0;
  for (const char of Array.from(word)) {
    const charWidth = terminalCharWidth(char);
    if (current && currentWidth + charWidth > maxWidth) {
      chunks.push(current);
      current = '';
      currentWidth = 0;
    }
    current += char;
    currentWidth += charWidth;
    if (currentWidth >= maxWidth) {
      chunks.push(current);
      current = '';
      currentWidth = 0;
    }
  }
  if (current) chunks.push(current);
  return chunks.length ? chunks : [''];
}

function terminalTextWidth(text: string): number {
  return Array.from(text).reduce((width, char) => width + terminalCharWidth(char), 0);
}

function terminalCharWidth(char: string): number {
  const code = char.codePointAt(0) ?? 0;
  if (code === 0 || code < 32 || (code >= 0x7f && code < 0xa0)) return 0;
  if (isCombiningCodePoint(code)) return 0;
  return isWideCodePoint(code) ? 2 : 1;
}

function isCombiningCodePoint(code: number): boolean {
  return (
    (code >= 0x0300 && code <= 0x036f) ||
    (code >= 0x1ab0 && code <= 0x1aff) ||
    (code >= 0x1dc0 && code <= 0x1dff) ||
    (code >= 0x20d0 && code <= 0x20ff) ||
    (code >= 0xfe20 && code <= 0xfe2f)
  );
}

function isWideCodePoint(code: number): boolean {
  return (
    (code >= 0x1100 && code <= 0x115f) ||
    code === 0x2329 ||
    code === 0x232a ||
    (code >= 0x2e80 && code <= 0xa4cf) ||
    (code >= 0xac00 && code <= 0xd7a3) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe10 && code <= 0xfe19) ||
    (code >= 0xfe30 && code <= 0xfe6f) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6) ||
    (code >= 0x1f300 && code <= 0x1faff) ||
    (code >= 0x20000 && code <= 0x3fffd)
  );
}

function displayWorkspace(workspace: string): string {
  const home = homedir();
  if (workspace === home) return '~';
  if (workspace.startsWith(`${home}${path.sep}`)) return `~${workspace.slice(home.length)}`;
  return workspace;
}

function completeMentionSelection(line: string, options: InkCompletionOptions): { completions: string[]; replaceStart: number; replaceEnd: number } {
  const match = /(^|\s)(@[^\s]*)$/.exec(line);
  if (!match) return { completions: [], replaceStart: line.length, replaceEnd: line.length };
  const token = match[2] ?? '';
  const prefix = token.slice(1);
  const replaceStart = line.length - token.length;
  const agentCompletions = [...new Set(options.subagentNames ?? [])]
    .sort()
    .filter((name) => name.startsWith(prefix))
    .map((name) => `@${name}`);
  const fileCompletions = [...new Set(options.filePaths ?? [])]
    .sort()
    .filter((filePath) => filePath.startsWith(prefix))
    .map((filePath) => `@${filePath}`);
  return { completions: [...agentCompletions, ...fileCompletions], replaceStart, replaceEnd: line.length };
}

function completeAgentSelection(line: string, subagentNames: string[]): { completions: string[]; replaceStart: number; replaceEnd: number } {
  const uniqueNames = [...new Set(subagentNames)].sort();
  if (uniqueNames.length === 0) return { completions: [], replaceStart: line.length, replaceEnd: line.length };
  const leadingLength = line.length - line.trimStart().length;
  const trimmed = line.trimStart();
  if (/^@[A-Za-z0-9_-]*$/.test(trimmed)) {
    const prefix = trimmed.slice(1);
    return {
      completions: uniqueNames.filter((name) => name.startsWith(prefix)).map((name) => `@${name}`),
      replaceStart: leadingLength,
      replaceEnd: line.length,
    };
  }
  if (!trimmed.startsWith('/agents run')) return { completions: [], replaceStart: line.length, replaceEnd: line.length };

  const tokens = [...line.matchAll(/\S+/g)].map((match) => ({ value: match[0], start: match.index ?? 0, end: (match.index ?? 0) + match[0].length }));
  const commandIndex = tokens.findIndex((token) => token.start >= leadingLength && token.value === '/agents');
  if (commandIndex < 0 || tokens[commandIndex + 1]?.value !== 'run') return { completions: [], replaceStart: line.length, replaceEnd: line.length };

  for (let index = commandIndex + 2; index < tokens.length; index++) {
    const token = tokens[index];
    if (token.value === '--agents') {
      const next = tokens[index + 1];
      if (!next) return completeAgentPrefix(uniqueNames, '', line.length, line.length);
      return completeAgentValueToken(uniqueNames, next.value, next.start, next.end);
    }
    if (token.value.startsWith('--agents=')) {
      const valueStart = token.start + '--agents='.length;
      return completeAgentValueToken(uniqueNames, token.value.slice('--agents='.length), valueStart, token.end);
    }
  }

  return { completions: [], replaceStart: line.length, replaceEnd: line.length };
}

function completeAgentValueToken(names: string[], value: string, valueStart: number, valueEnd: number): { completions: string[]; replaceStart: number; replaceEnd: number } {
  const comma = value.lastIndexOf(',');
  const prefix = comma >= 0 ? value.slice(comma + 1) : value;
  const replaceStart = valueStart + (comma >= 0 ? comma + 1 : 0);
  return completeAgentPrefix(names, prefix, replaceStart, valueEnd);
}

function completeAgentPrefix(names: string[], prefix: string, replaceStart: number, replaceEnd: number): { completions: string[]; replaceStart: number; replaceEnd: number } {
  const completions = names.filter((name) => name.startsWith(prefix));
  return { completions, replaceStart, replaceEnd };
}
