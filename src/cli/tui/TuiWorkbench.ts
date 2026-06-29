import { createInterface } from 'node:readline/promises';
import type { Readable } from 'node:stream';
import { renderMarkdown, StreamingMarkdownRenderer } from '../ui/markdown.js';
import { renderRunActivitySummary } from '../ui/RunActivitySummary.js';
import { tuiReadlineCompleter } from './TuiCommandCatalog.js';
import { parseTuiInput } from './TuiCommandRouter.js';
import { formatTuiEvent } from './TuiEventFormatter.js';
import { renderResumeSummary, renderRunFooter, renderSessionList, renderTuiBanner, renderTuiHelp } from './TuiRenderer.js';
import { renderTuiDashboard, renderTuiPalette, renderTuiPanel, renderTuiTimeline } from './TuiScreen.js';
import type { ActiveTuiSession, TuiAgentInput, TuiPanelId, TuiSessionManagementAction, TuiSnapshot, TuiTimelineItem, TuiWorkbenchOptions } from './TuiTypes.js';
import { parseAgentsRunArgs } from './TuiAgentCommands.js';

export class TuiWorkbench {
  private activeSession?: ActiveTuiSession;
  private lastSessionId?: string;
  private lastPlanTask?: string;
  private snapshot?: TuiSnapshot;
  private activePanel: TuiPanelId = 'dashboard';
  private lastCommand?: string;
  private activeRunController?: AbortController;
  private readonly timeline: TuiTimelineItem[] = [];

  constructor(readonly options: TuiWorkbenchOptions) {}

  async run(): Promise<void> {
    const snapshot = await this.options.loadSnapshot();
    this.snapshot = snapshot;
    if (snapshot.activeSessionId) {
      this.activeSession = { sessionId: snapshot.activeSessionId };
      this.lastSessionId = snapshot.activeSessionId;
    }
    this.write(renderTuiBanner(snapshot));

    for await (const line of this.readLines()) {
      const parsed = parseTuiInput(line, this.lastPlanTask);
      if (parsed.kind === 'empty') {
        this.write('Enter a prompt or /help.');
        continue;
      }
      this.lastCommand = parsed.raw;
      if (parsed.kind === 'control') {
        const shouldContinue = await this.handleControl(parsed.command, parsed.args);
        if (!shouldContinue) return;
        continue;
      }
      if (parsed.kind === 'agent_mention') {
        if (!this.options.runAgents) {
          this.write('Agent teams are not available in this runtime.');
          continue;
        }
        this.write(this.renderPanel('agents', 'Agents', await this.options.runAgents(parsed.task, parsed.agents)));
        continue;
      }
      if (parsed.mode === 'plan') this.lastPlanTask = parsed.task;
      await this.runAgentTurn({
        mode: parsed.mode,
        task: parsed.task,
      });
    }
    this.write('Bye.');
  }

  private async handleControl(command: string, args: string[]): Promise<boolean> {
    if (command === 'exit') {
      this.write('Bye.');
      return false;
    }
    if (command === 'help') {
      this.write(renderTuiHelp());
      return true;
    }
    if (command === 'dashboard') {
      this.activePanel = 'dashboard';
      this.write(this.renderDashboard());
      return true;
    }
    if (command === 'timeline') {
      this.activePanel = 'timeline';
      this.write(renderTuiTimeline(this.timeline));
      return true;
    }
    if (command === 'palette') {
      this.activePanel = 'palette';
      this.write(renderTuiPalette());
      return true;
    }
    if (command === 'status') {
      this.write(this.renderPanel('status', 'Status', await this.options.statusReport()));
      return true;
    }
    if (command === 'workspace') {
      const action = args[0] ?? 'list';
      if (action !== 'list') {
        this.write(this.renderPanel('workspace', 'Workspace', 'Usage: /workspace [list]'));
        return true;
      }
      if (!this.options.workspaceReport) {
        this.write(this.renderPanel('workspace', 'Workspace', 'Workspace directory management is not available in this runtime.'));
        return true;
      }
      this.write(this.renderPanel('workspace', 'Workspace', await this.options.workspaceReport()));
      return true;
    }
    if (command === 'add-dir') {
      const directory = args.join(' ').trim();
      if (!directory) {
        this.write(this.renderPanel('workspace', 'Workspace', 'Usage: /add-dir <path>'));
        return true;
      }
      if (!this.options.addWorkspaceDirectory) {
        this.write(this.renderPanel('workspace', 'Workspace', 'Workspace directory management is not available in this runtime.'));
        return true;
      }
      this.write(this.renderPanel('workspace', 'Workspace', await this.options.addWorkspaceDirectory(directory)));
      return true;
    }
    if (command === 'sessions') {
      if (args.length > 0) {
        this.write(this.renderPanel('sessions', 'Sessions', await this.handleSessionCommand(args)));
        return true;
      }
      this.write(this.renderPanel('sessions', 'Sessions', renderSessionList(await this.options.listSessions())));
      return true;
    }
    if (command === 'resume') {
      const id = args[0];
      if (!id) {
        this.write('Usage: /resume <session-id>');
        return true;
      }
      const resumed = await this.options.resumeSession(id);
      this.activeSession = { sessionId: resumed.sessionId, messages: resumed.messages };
      this.lastSessionId = resumed.sessionId;
      this.write(this.renderPanel('resume', 'Resume', renderResumeSummary(resumed)));
      return true;
    }
    if (command === 'rename') {
      const id = this.currentSessionId();
      const name = args.join(' ').trim();
      if (!id) {
        this.write('No active session. Usage: /rename <name>');
        return true;
      }
      if (!name) {
        this.write('Usage: /rename <name>');
        return true;
      }
      this.write(this.renderPanel('sessions', 'Sessions', await this.runSessionAction({ action: 'rename', id, name })));
      return true;
    }
    if (command === 'trace') {
      const id = args[0] ?? this.currentSessionId();
      if (!id) {
        this.write('No active session. Usage: /trace <session-id>');
        return true;
      }
      this.write(this.renderPanel('trace', 'Trace', await this.options.traceReport(id)));
      return true;
    }
    if (command === 'context') {
      const task = args.join(' ').trim();
      if (!task) {
        this.write('Usage: /context <task>');
        return true;
      }
      this.write(this.renderPanel('context', 'Context', await this.options.contextReport(task)));
      return true;
    }
    if (command === 'mcp') {
      this.write(this.renderPanel('mcp', 'MCP', await this.options.mcpReport()));
      return true;
    }
    if (command === 'plugins') {
      this.write(this.renderPanel('plugins', 'Plugins', await this.options.pluginsReport()));
      return true;
    }
    if (command === 'models') {
      this.write(this.renderPanel('models', 'Models', await this.options.modelsReport()));
      return true;
    }
    if (command === 'tasks') {
      this.write(this.renderPanel('tasks', 'Tasks', await this.options.tasksReport()));
      return true;
    }
    if (command === 'checkpoints') {
      const [action, id] = args;
      if (action === 'restore') {
        if (!id) {
          this.write('Usage: /checkpoints restore <checkpoint-id>');
          return true;
        }
        if (!this.options.restoreCheckpoint) {
          this.write('Checkpoint restore is not available in this runtime.');
          return true;
        }
        this.write(this.renderPanel('checkpoints', 'Checkpoints', await this.options.restoreCheckpoint(id)));
        return true;
      }
      if (action === 'show') {
        if (!id) {
          this.write('Usage: /checkpoints show <checkpoint-id>');
          return true;
        }
        if (!this.options.checkpointsReport) {
          this.write('Checkpoints are not available in this runtime.');
          return true;
        }
        this.write(this.renderPanel('checkpoints', 'Checkpoints', await this.options.checkpointsReport(id)));
        return true;
      }
      if (action === 'diff') {
        if (!id) {
          this.write('Usage: /checkpoints diff <checkpoint-id|latest>');
          return true;
        }
        if (!this.options.checkpointDiffReport) {
          this.write('Checkpoint diff is not available in this runtime.');
          return true;
        }
        this.write(this.renderPanel('checkpoints', 'Checkpoints', await this.options.checkpointDiffReport(id)));
        return true;
      }
      if (!this.options.checkpointsReport) {
        this.write('Checkpoints are not available in this runtime.');
        return true;
      }
      this.write(this.renderPanel('checkpoints', 'Checkpoints', await this.options.checkpointsReport()));
      return true;
    }
    if (command === 'agents') {
      const [action, ...rest] = args;
      if (action === 'profiles') {
        if (!this.options.agentProfilesReport) {
          this.write('Agent profiles are not available in this runtime.');
          return true;
        }
        this.write(this.renderPanel('agents', 'Agent Profiles', await this.options.agentProfilesReport()));
        return true;
      }
      if (action === 'run') {
        if (!this.options.runAgents) {
          this.write('Agent teams are not available in this runtime.');
          return true;
        }
        const parsed = parseAgentsRunArgs(rest);
        const task = parsed.task;
        if (!task) {
          this.write('Usage: /agents run [--agents ExploreAgent,ReviewAgent] <task>');
          return true;
        }
        this.write(this.renderPanel('agents', 'Agents', await this.options.runAgents(task, parsed.agents)));
        return true;
      }
      if (action === 'cancel') {
        const id = rest[0];
        if (!id) {
          this.write('Usage: /agents cancel <task-id>');
          return true;
        }
        if (!this.options.cancelAgentTask) {
          this.write('Agent cancellation is not available in this runtime.');
          return true;
        }
        this.write(this.renderPanel('agents', 'Agents', await this.options.cancelAgentTask(id)));
        return true;
      }
      if (action === 'compare') {
        const id = rest[0];
        if (!id) {
          this.write('Usage: /agents compare <task-id>');
          return true;
        }
        const report = this.options.agentsReport ? await this.options.agentsReport(id, 'compare') : await this.options.tasksReport();
        this.write(this.renderPanel('agents', 'Agents', report));
        return true;
      }
      if (action === 'show') {
        const id = rest[0];
        if (!id) {
          this.write('Usage: /agents show <task-id>');
          return true;
        }
        const report = this.options.agentsReport ? await this.options.agentsReport(id) : await this.options.tasksReport();
        this.write(this.renderPanel('agents', 'Agents', report));
        return true;
      }
      const report = this.options.agentsReport ? await this.options.agentsReport() : await this.options.tasksReport();
      this.write(this.renderPanel('agents', 'Agents', report));
      return true;
    }
    if (command === 'sandbox') {
      const action = args[0];
      if (action && !['enable', 'disable', 'status', 'verify'].includes(action)) {
        this.write(this.renderPanel('sandbox', 'Sandbox', 'Usage: /sandbox [enable|disable|status|verify]'));
        return true;
      }
      if (!this.options.sandboxReport) {
        this.write(this.renderPanel('sandbox', 'Sandbox', 'Sandbox controls are not available in this runtime.'));
        return true;
      }
      this.write(this.renderPanel('sandbox', 'Sandbox', await this.options.sandboxReport(action as 'enable' | 'disable' | 'status' | 'verify' | undefined)));
      return true;
    }
    if (command === 'permissions') {
      this.write(this.renderPanel('permissions', 'Permissions', await this.handlePermissionCommand(args)));
      return true;
    }
    if (command === 'memory') {
      this.write(this.renderPanel('memory', 'Memory', await this.options.memoryReport()));
      return true;
    }
    if (command === 'cost') {
      const id = args[0] ?? this.currentSessionId();
      if (!id) {
        this.write('No active session. Usage: /cost <session-id>');
        return true;
      }
      this.write(this.renderPanel('cost', 'Cost', await this.options.costReport(id)));
      return true;
    }
    if (command === 'clear') {
      this.activeSession = undefined;
      this.lastSessionId = undefined;
      this.timeline.length = 0;
      this.writeRaw('\u001b[2J\u001b[H');
      this.write('Screen cleared; next agent turn starts a new session.');
      return true;
    }
    if (command === 'stop') {
      if (!this.activeRunController || this.activeRunController.signal.aborted) {
        this.write('No active run to stop.');
        return true;
      }
      this.activeRunController.abort();
      this.write('Stopping current run...');
      return true;
    }
    if (command === 'undo') {
      const action = args[0];
      if (action && action !== 'preview') {
        this.write(this.renderPanel('checkpoints', 'Checkpoints', 'Usage: /undo [preview]'));
        return true;
      }
      if (action === 'preview') {
        if (!this.options.checkpointDiffReport) {
          this.write(this.renderPanel('checkpoints', 'Checkpoints', 'Checkpoint diff is not available in this runtime.'));
          return true;
        }
        this.write(this.renderPanel('checkpoints', 'Checkpoints', await this.options.checkpointDiffReport('latest')));
        return true;
      }
      if (!this.options.restoreCheckpoint) {
        this.write(this.renderPanel('checkpoints', 'Checkpoints', 'Checkpoint restore is not available in this runtime.'));
        return true;
      }
      this.write(this.renderPanel('checkpoints', 'Checkpoints', await this.options.restoreCheckpoint('latest')));
      return true;
    }
    this.write(`Unknown command: /${command}`);
    return true;
  }

  private async handleSessionCommand(args: string[]): Promise<string> {
    const [action, ...rest] = args;
    if (action === 'rm' || action === 'remove' || action === 'delete') {
      const id = rest[0];
      if (!id) return 'Usage: /sessions rm <session-id>';
      return this.runSessionAction({ action: 'remove', id });
    }
    if (action === 'clean') return this.runSessionAction({ action: 'clean' });
    if (action === 'keep') {
      const count = Number(rest[0]);
      if (!Number.isInteger(count) || count < 0) return 'Usage: /sessions keep <count>';
      return this.runSessionAction({ action: 'keep', count });
    }
    if (action === 'rename') {
      const [id, ...nameParts] = rest;
      const name = nameParts.join(' ').trim();
      if (!id || !name) return 'Usage: /sessions rename <session-id> <name>';
      return this.runSessionAction({ action: 'rename', id, name });
    }
    return 'Usage: /sessions [clean|keep <count>|rm <session-id>|rename <session-id> <name>]';
  }

  private async runSessionAction(action: TuiSessionManagementAction): Promise<string> {
    if (!this.options.manageSessions) return 'Session management is not available in this runtime.';
    const result = await this.options.manageSessions(action);
    if (action.action === 'remove' && this.currentSessionId() === action.id) {
      this.activeSession = undefined;
      this.lastSessionId = undefined;
    }
    return result;
  }

  private async runAgentTurn(input: Pick<TuiAgentInput, 'mode' | 'task'>): Promise<void> {
    const controller = new AbortController();
    this.activeRunController = controller;
    try {
      const active = await this.resolveActiveSession();
      const startedAt = Date.now();
      const streamingMarkdown = new StreamingMarkdownRenderer();
      let streamedAssistantText = false;
      this.addTimeline({ role: 'user', text: input.task });
      this.write(`Running ${input.mode}: ${input.task}`);
      const result = await this.options.runAgent({
        ...input,
        ...(active ? { sessionId: active.sessionId } : {}),
        ...(active?.messages?.length ? { initialMessages: active.messages } : {}),
        signal: controller.signal,
        onEvent: async (event) => {
          if (event.type === 'assistant_text' && typeof event.content === 'string') {
            streamedAssistantText = true;
            this.addTimeline({ role: 'assistant', text: event.content });
            this.writeRaw(streamingMarkdown.append(event.content));
            return;
          }
          const rendered = formatTuiEvent(event);
          if (rendered) {
            this.addTimeline({ role: 'event', text: rendered });
            this.write(rendered);
          }
        },
      });

      if (streamedAssistantText) {
        const tail = streamingMarkdown.flush();
        if (tail) this.writeRaw(tail);
        this.writeRaw('\n');
      } else {
        this.write(renderMarkdown(result.summary));
      }
      this.lastSessionId = result.sessionId;
      this.activeSession = { sessionId: result.sessionId };
      this.write(renderRunFooter(result.sessionId, renderRunActivitySummary(result.events, Date.now() - startedAt)));
    } finally {
      if (this.activeRunController === controller) this.activeRunController = undefined;
    }
  }

  private renderDashboard(): string {
    const snapshot = this.snapshot ?? {
      workspace: process.cwd(),
      provider: 'unknown',
      model: 'unknown',
      sandbox: 'unknown',
      sessions: 0,
      mcpServers: 0,
      plugins: 0,
    };
    return renderTuiDashboard({
      snapshot: { ...snapshot, activeSessionId: this.currentSessionId() ?? snapshot.activeSessionId },
      activePanel: this.activePanel,
      timelineSize: this.timeline.length,
      lastCommand: this.lastCommand,
    });
  }

  private renderPanel(id: TuiPanelId, title: string, body: string): string {
    this.activePanel = id;
    return renderTuiPanel({ title, body });
  }

  private async handlePermissionCommand(args: string[]): Promise<string> {
    if (args.length === 0) return this.options.permissionsReport();
    if (!this.options.updatePermissions) return 'Permission management is not available in this runtime.';
    const [action, ...rest] = args;
    if (action === 'allow' || action === 'deny') {
      const [tool, ...patternParts] = rest;
      if (!tool) return `Usage: /permissions ${action} <tool> [pattern]`;
      return this.options.updatePermissions({ action, tool, pattern: patternParts.join(' ') || '*' });
    }
    if (action === 'clear') return this.options.updatePermissions({ action: 'clear' });
    if (action === 'trust' || action === 'safe') return this.options.updatePermissions({ action: 'profile', profile: action });
    if (action === 'mode') {
      const mode = rest[0];
      if (!['ask', 'accept-edits', 'auto-sandbox', 'yolo'].includes(mode)) {
        return 'Usage: /permissions mode ask|accept-edits|auto-sandbox|yolo';
      }
      return this.options.updatePermissions({ action: 'mode', mode: mode as 'ask' | 'accept-edits' | 'auto-sandbox' | 'yolo' });
    }
    return [
      'Usage:',
      '/permissions',
      '/permissions allow <tool> [pattern]',
      '/permissions deny <tool> [pattern]',
      '/permissions clear',
      '/permissions mode ask|accept-edits|auto-sandbox|yolo',
    ].join('\n');
  }

  private addTimeline(item: TuiTimelineItem): void {
    this.timeline.push({ ...item, text: item.text.replace(/\s+/g, ' ').trim() });
    if (this.timeline.length > 100) this.timeline.splice(0, this.timeline.length - 100);
  }

  private async resolveActiveSession(): Promise<ActiveTuiSession | undefined> {
    if (!this.activeSession) return undefined;
    if (this.activeSession.messages) return this.activeSession;
    const resumed = await this.options.resumeSession(this.activeSession.sessionId);
    this.activeSession = { sessionId: resumed.sessionId, messages: resumed.messages };
    return this.activeSession;
  }

  private currentSessionId(): string | undefined {
    return this.activeSession?.sessionId ?? this.lastSessionId;
  }

  private async *readLines(): AsyncIterable<string> {
    if (this.options.lines) {
      for (const line of this.options.lines) yield line;
      return;
    }
    const input = this.options.input ?? process.stdin;
    const output = this.options.output ?? process.stdout;
    const rl = createInterface({ input, output, prompt: 'astra> ', completer: tuiReadlineCompleter });
    const shouldPrompt = Boolean((input as Readable & { isTTY?: boolean }).isTTY);
    try {
      if (shouldPrompt) rl.prompt();
      for await (const line of rl) {
        yield line;
        if (shouldPrompt) rl.prompt();
      }
    } finally {
      rl.close();
    }
  }

  private write(message: string): void {
    const write = this.options.write ?? ((value: string) => this.options.output?.write(`${value}\n`));
    write(message);
  }

  private writeRaw(message: string): void {
    const writeRaw =
      this.options.writeRaw ??
      ((value: string) => {
        if (this.options.output) this.options.output.write(value);
        else this.write(value);
      });
    writeRaw(message);
  }
}
