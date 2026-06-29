import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Box, Text, useApp, useCursor, useInput, useStdout, useWindowSize } from 'ink';
import type { ApprovalDecision, ApprovalRequest } from '../../ui/approvalPrompt.js';
import { mergeAssistantText, normalizeAssistantText } from '../../ui/markdown.js';
import { renderRunActivitySummary } from '../../ui/RunActivitySummary.js';
import { renderResumeSummary, renderSessionList } from '../TuiRenderer.js';
import { parseTuiInput } from '../TuiCommandRouter.js';
import { formatTuiEvent } from '../TuiEventFormatter.js';
import type { ActiveTuiSession, TuiAgentInput, TuiPanelId, TuiSessionManagementAction, TuiSnapshot, TuiTimelineItem, TuiWorkbenchOptions } from '../TuiTypes.js';
import {
  buildDashboardPanel,
  calculateBottomBarRows,
  buildInlineCompletionMenu,
  buildInputRule,
  buildInkHeader,
  buildSlashCommandMenu,
  calculateInkLayout,
  calculateInputCursorPosition,
  calculateTimelineContentRows,
  adjustTimelineScrollOffset,
  clampTimelineScrollOffset,
  disableMouseTrackingSequence,
  enableMouseTrackingSequence,
  formatInkHeaderLines,
  formatPermissionStatus,
  buildPalettePanel,
  compactTimelineText,
  completeInkInput,
  formatActiveTaskTitle,
  formatTaskSummary,
  formatThinkingStatus,
  countTimelineViewportLines,
  isSgrMouseEvent,
  nextPermissionMode,
  parseSubagentProfileNames,
  parseSgrMouseEvents,
  parseTerminalScrollActions,
  parseTaskSummary,
  previewInkCompletions,
  renderPanelViewportLines,
  resolveInkEnterAction,
  shouldArrowKeyScrollTimeline,
  shouldAutoRefreshPanel,
  shouldCyclePermissionMode,
  timelineBodyJustify,
  renderTimelineViewportLines,
  type InkSlashCommandMenuItem,
  type InkInlineCompletionMenuItem,
  type InkPanelModel,
  type InkTaskSummary,
} from './InkTuiModel.js';
import { approvalDecisionFromKey, renderApprovalLines } from './InkApprovalModel.js';
import { parseAgentsRunArgs } from '../TuiAgentCommands.js';

interface InkTuiAppProps {
  options: TuiWorkbenchOptions;
  version: string;
}

const emptyTaskSummary: InkTaskSummary = { total: 0, done: 0, inProgress: 0, open: 0 };

interface PendingApproval {
  request: ApprovalRequest;
  resolve: (decision: Exclude<ApprovalDecision, { type: 'show_diff' }>) => void;
  showDiff: boolean;
}

export function InkTuiApp({ options, version }: InkTuiAppProps): React.JSX.Element {
  const { exit } = useApp();
  const { setCursorPosition } = useCursor();
  const { stdout } = useStdout();
  const { rows, columns } = useWindowSize();
  const [snapshot, setSnapshot] = useState<TuiSnapshot>();
  const [activePanel, setActivePanel] = useState<TuiPanelId>('dashboard');
  const [panel, setPanel] = useState<InkPanelModel>({ panel: 'dashboard', title: 'Workspace', body: 'Loading workspace...' });
  const [timeline, setTimeline] = useState<TuiTimelineItem[]>([]);
  const [timelineScrollOffset, setTimelineScrollOffset] = useState(0);
  const [input, setInput] = useState('');
  const [completionIndex, setCompletionIndex] = useState(0);
  const [history, setHistory] = useState<string[]>([]);
  const [, setHistoryIndex] = useState<number | undefined>();
  const [lastPlanTask, setLastPlanTask] = useState<string>();
  const [activeSession, setActiveSession] = useState<ActiveTuiSession>();
  const [lastSessionId, setLastSessionId] = useState<string>();
  const [status, setStatus] = useState('Loading workspace...');
  const [activeTask, setActiveTask] = useState('Start with /plan, /act, or a plain prompt');
  const [taskSummary, setTaskSummary] = useState<InkTaskSummary>(emptyTaskSummary);
  const [subagentNames, setSubagentNames] = useState<string[]>([]);
  const [filePaths, setFilePaths] = useState<string[]>([]);
  const [isRunning, setIsRunning] = useState(false);
  const [runStartedAtMs, setRunStartedAtMs] = useState<number>();
  const [thinkingNowMs, setThinkingNowMs] = useState(() => Date.now());
  const [approval, setApproval] = useState<PendingApproval>();
  const activeRunControllerRef = useRef<AbortController | undefined>(undefined);
  const lastMouseDragYRef = useRef<number | undefined>(undefined);

  const appendTimeline = useCallback((item: TuiTimelineItem) => {
    setTimeline((current) => [...current, { ...item, text: cleanText(item.text) }].slice(-120));
    setTimelineScrollOffset((current) => (current > 0 ? current + 1 : 0));
  }, []);

  const replaceTimelineItem = useCallback((id: string, item: TuiTimelineItem) => {
    setTimeline((current) => current.map((entry) => (entry.id === id ? { ...entry, ...item, id, text: cleanText(item.text) } : entry)));
  }, []);

  const appendAssistantText = useCallback((text: string) => {
    const mergedText = mergeAssistantText('', text);
    if (!mergedText) return;
    setTimeline((current) => {
      const last = current.at(-1);
      if (last?.role === 'assistant') {
        const mergedText = mergeAssistantText(last.text, text);
        if (!mergedText) return current;
        const merged: TuiTimelineItem = { role: 'assistant', text: mergedText };
        return [...current.slice(0, -1), merged].slice(-120);
      }
      const next: TuiTimelineItem = { role: 'assistant', text: mergedText };
      return [...current, next].slice(-120);
    });
    setTimelineScrollOffset((offset) => (offset > 0 ? offset + 1 : 0));
  }, []);

  const refreshTasks = useCallback(async () => {
    try {
      setTaskSummary(parseTaskSummary(await options.tasksReport()));
    } catch (error) {
      appendTimeline({ role: 'system', text: errorMessage(error) });
    }
  }, [appendTimeline, options]);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const loaded = await options.loadSnapshot();
        if (!alive) return;
        setSnapshot(loaded);
        setActiveSession(loaded.activeSessionId ? { sessionId: loaded.activeSessionId } : undefined);
        setLastSessionId(loaded.activeSessionId);
        setActivePanel('dashboard');
        setPanel(buildDashboardPanel(loaded, 'dashboard', 0));
        setStatus('Ready');
        await refreshTasks();
        if (options.agentProfilesReport) {
          try {
            const profiles = await options.agentProfilesReport();
            if (alive) setSubagentNames(parseSubagentProfileNames(profiles));
          } catch {
            if (alive) setSubagentNames([]);
          }
        }
        if (options.fileMentionsReport) {
          try {
            const files = await options.fileMentionsReport();
            if (alive) setFilePaths(files);
          } catch {
            if (alive) setFilePaths([]);
          }
        }
      } catch (error) {
        if (!alive) return;
        setStatus('Startup failed');
        setPanel({ panel: 'dashboard', title: 'Startup Error', body: errorMessage(error) });
      }
    })();
    return () => {
      alive = false;
    };
  }, [options, refreshTasks]);

  useEffect(() => {
    if (!options.installApprovalPrompt) return undefined;
    options.installApprovalPrompt((request) => {
      setStatus(`Approval requested: ${request.tool}`);
      return new Promise((resolve) => {
        setApproval({ request, resolve, showDiff: false });
      });
    });
    return () => {
      options.installApprovalPrompt?.(undefined);
    };
  }, [options]);

  const setReportPanel = useCallback(async (panelId: TuiPanelId, title: string, load: () => Promise<string>) => {
    setStatus(`Loading ${title.toLowerCase()}...`);
    setActivePanel(panelId);
    setPanel({ panel: panelId, title, body: `Loading ${title.toLowerCase()}...` });
    const body = await load();
    setActivePanel(panelId);
    setPanel({ panel: panelId, title, body });
    setStatus(title);
  }, []);

  const runSessionAction = useCallback(
    async (action: TuiSessionManagementAction): Promise<string> => {
      if (!options.manageSessions) return 'Session management is not available in this runtime.';
      const result = await options.manageSessions(action);
      if (action.action === 'remove' && currentSessionId(activeSession, lastSessionId) === action.id) {
        setActiveSession(undefined);
        setLastSessionId(undefined);
      }
      return result;
    },
    [activeSession, lastSessionId, options],
  );

  const handleSessionCommand = useCallback(
    async (args: string[]): Promise<string> => {
      const [action, ...rest] = args;
      if (action === 'rm' || action === 'remove' || action === 'delete') {
        const id = rest[0];
        if (!id) return 'Usage: /sessions rm <session-id>';
        return runSessionAction({ action: 'remove', id });
      }
      if (action === 'clean') return runSessionAction({ action: 'clean' });
      if (action === 'keep') {
        const count = Number(rest[0]);
        if (!Number.isInteger(count) || count < 0) return 'Usage: /sessions keep <count>';
        return runSessionAction({ action: 'keep', count });
      }
      if (action === 'rename') {
        const [id, ...nameParts] = rest;
        const name = nameParts.join(' ').trim();
        if (!id || !name) return 'Usage: /sessions rename <session-id> <name>';
        return runSessionAction({ action: 'rename', id, name });
      }
      return 'Usage: /sessions [clean|keep <count>|rm <session-id>|rename <session-id> <name>]';
    },
    [runSessionAction],
  );

  const stopActiveRun = useCallback((): boolean => {
    const controller = activeRunControllerRef.current;
    if (!controller || controller.signal.aborted) {
      setStatus('No active run to stop');
      return false;
    }
    controller.abort();
    setStatus('Stopping current run...');
    appendTimeline({ role: 'system', text: 'Stopping current run...' });
    return true;
  }, [appendTimeline]);

  const refreshVisiblePanel = useCallback(async () => {
    if (activePanel === 'agents' && options.agentsReport) {
      setPanel({ panel: 'agents', title: 'Agents', body: await options.agentsReport() });
      await refreshTasks();
      return;
    }
    if (activePanel === 'tasks') {
      setPanel({ panel: 'tasks', title: 'Tasks', body: await options.tasksReport() });
      await refreshTasks();
    }
  }, [activePanel, options, refreshTasks]);

  useEffect(() => {
    if (!shouldAutoRefreshPanel(activePanel)) return undefined;
    const timer = setInterval(() => {
      void refreshVisiblePanel();
    }, 2000);
    return () => clearInterval(timer);
  }, [activePanel, refreshVisiblePanel]);

  useEffect(() => {
    if (!isRunning || runStartedAtMs === undefined) return undefined;
    setThinkingNowMs(Date.now());
    const timer = setInterval(() => setThinkingNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [isRunning, runStartedAtMs]);

  const completions = useMemo(() => previewInkCompletions(input, { subagentNames, filePaths }), [filePaths, input, subagentNames]);
  const commandMenu = useMemo(() => buildSlashCommandMenu(input, 7, completionIndex), [completionIndex, input]);
  const inlineCompletionMenu = useMemo(
    () => buildInlineCompletionMenu(input, { subagentNames, filePaths }, 7, completionIndex),
    [completionIndex, filePaths, input, subagentNames],
  );
  const hasTrailingTaskLine = Boolean(taskSummary.activeTitle || (activeTask && isRunning));
  const bottomRows = calculateBottomBarRows({
    commandMenuItems: commandMenu.length,
    inlineCompletionItems: inlineCompletionMenu.length,
    completionItems: completions.length,
    isRunning,
    hasTrailingTaskLine,
  });
  const mainLayout = calculateInkLayout({ rows, columns, activePanel, isRunning, bottomRows });
  const { timelineLimit, panelLimit, rightPanelWidth, timelineWidth } = mainLayout;
  const totalTimelineLines = countTimelineViewportLines(timeline, timelineWidth);
  const visibleTimeline = renderTimelineViewportLines(timeline, timelineLimit, timelineScrollOffset, timelineWidth);
  const mainContentRows = calculateTimelineContentRows({
    visibleTimelineLines: visibleTimeline.length || 1,
    timelineLimit,
    showRightPanel: mainLayout.showRightPanel,
  });

  useEffect(() => {
    if (!stdout.isTTY) return undefined;
    stdout.write(enableMouseTrackingSequence);
    return () => {
      stdout.write(disableMouseTrackingSequence);
    };
  }, [stdout]);

  useEffect(() => {
    setTimelineScrollOffset((current) => clampTimelineScrollOffset(current, totalTimelineLines, timelineLimit));
  }, [totalTimelineLines, timelineLimit]);

  const handlePermissionCommand = useCallback(
    async (args: string[]): Promise<string> => {
      if (args.length === 0) return options.permissionsReport();
      if (!options.updatePermissions) return 'Permission management is not available in this runtime.';
      const [action, ...rest] = args;
      if (action === 'allow' || action === 'deny') {
        const [tool, ...patternParts] = rest;
        if (!tool) return `Usage: /permissions ${action} <tool> [pattern]`;
        return options.updatePermissions({ action, tool, pattern: patternParts.join(' ') || '*' });
      }
      if (action === 'clear') return options.updatePermissions({ action: 'clear' });
      if (action === 'trust' || action === 'safe') return options.updatePermissions({ action: 'profile', profile: action });
      if (action === 'mode') {
        const mode = rest[0];
        if (!['ask', 'accept-edits', 'auto-sandbox', 'yolo'].includes(mode)) {
          return 'Usage: /permissions mode ask|accept-edits|auto-sandbox|yolo';
        }
        return options.updatePermissions({ action: 'mode', mode: mode as 'ask' | 'accept-edits' | 'auto-sandbox' | 'yolo' });
      }
      return [
        'Usage:',
        '/permissions',
        '/permissions allow <tool> [pattern]',
        '/permissions deny <tool> [pattern]',
        '/permissions clear',
        '/permissions mode ask|accept-edits|auto-sandbox|yolo',
      ].join('\n');
    },
    [options],
  );

  const cyclePermissionMode = useCallback(async () => {
    if (!options.updatePermissions) {
      setStatus('Permission mode switching is not available');
      return;
    }
    const mode = nextPermissionMode(snapshot?.permissionMode);
    try {
      await options.updatePermissions({ action: 'mode', mode });
      setSnapshot((current) => (current ? { ...current, permissionMode: mode } : current));
      setStatus(`Permission mode: ${mode}`);
    } catch (error) {
      setStatus(`Permission mode failed: ${errorMessage(error)}`);
    }
  }, [options, snapshot?.permissionMode]);

  const runControlCommand = useCallback(
    async (command: string, args: string[]) => {
      try {
        if (command === 'exit') {
          exit();
          return;
        }
        if (command === 'stop') {
          stopActiveRun();
          return;
        }
        if (command === 'help' || command === 'palette') {
          const next = buildPalettePanel();
          setActivePanel(next.panel);
          setPanel(next);
          setStatus('Command palette');
          return;
        }
        if (command === 'dashboard') {
          const loaded = snapshot ?? (await options.loadSnapshot());
          setSnapshot(loaded);
          const next = buildDashboardPanel(loaded, 'dashboard', timeline.length);
          setActivePanel(next.panel);
          setPanel(next);
          setStatus('Dashboard');
          await refreshTasks();
          return;
        }
        if (command === 'timeline') {
          const next = {
            panel: 'timeline' as const,
            title: 'Timeline',
            body: timeline.length ? timeline.map(compactTimelineText).join('\n') : 'Timeline is empty.',
          };
          setActivePanel(next.panel);
          setPanel(next);
          setStatus('Timeline');
          return;
        }
        if (command === 'clear') {
          setTimeline([]);
          setActiveSession(undefined);
          setLastSessionId(undefined);
          setPanel({ panel: 'timeline', title: 'Timeline', body: 'Timeline cleared.' });
          setActivePanel('timeline');
          setStatus('New session ready');
          return;
        }
        if (command === 'undo') {
          const action = args[0];
          if (action && action !== 'preview') {
            setPanel({ panel: 'checkpoints', title: 'Checkpoints', body: 'Usage: /undo [preview]' });
            setActivePanel('checkpoints');
            return;
          }
          if (action === 'preview') {
            if (!options.checkpointDiffReport) {
              setPanel({ panel: 'checkpoints', title: 'Checkpoints', body: 'Checkpoint diff is not available in this runtime.' });
              setActivePanel('checkpoints');
              return;
            }
            await setReportPanel('checkpoints', 'Checkpoints', () => options.checkpointDiffReport!('latest'));
            return;
          }
          if (!options.restoreCheckpoint) {
            setPanel({ panel: 'checkpoints', title: 'Checkpoints', body: 'Checkpoint restore is not available in this runtime.' });
            setActivePanel('checkpoints');
            return;
          }
          await setReportPanel('checkpoints', 'Checkpoints', () => options.restoreCheckpoint!('latest'));
          return;
        }
        if (command === 'status') {
          await setReportPanel('status', 'Status', options.statusReport);
          return;
        }
        if (command === 'workspace') {
          const action = args[0] ?? 'list';
          if (action !== 'list') {
            setPanel({ panel: 'workspace', title: 'Workspace', body: 'Usage: /workspace [list]' });
            setActivePanel('workspace');
            return;
          }
          if (!options.workspaceReport) {
            setPanel({ panel: 'workspace', title: 'Workspace', body: 'Workspace directory management is not available in this runtime.' });
            setActivePanel('workspace');
            return;
          }
          await setReportPanel('workspace', 'Workspace', options.workspaceReport);
          return;
        }
        if (command === 'add-dir') {
          const directory = args.join(' ').trim();
          if (!directory) {
            setPanel({ panel: 'workspace', title: 'Workspace', body: 'Usage: /add-dir <path>' });
            setActivePanel('workspace');
            return;
          }
          if (!options.addWorkspaceDirectory) {
            setPanel({ panel: 'workspace', title: 'Workspace', body: 'Workspace directory management is not available in this runtime.' });
            setActivePanel('workspace');
            return;
          }
          await setReportPanel('workspace', 'Workspace', async () => {
            const result = await options.addWorkspaceDirectory!(directory);
            if (options.fileMentionsReport) {
              try {
                setFilePaths(await options.fileMentionsReport());
              } catch {
                setFilePaths([]);
              }
            }
            return result;
          });
          return;
        }
        if (command === 'sessions') {
          if (args.length > 0) {
            await setReportPanel('sessions', 'Sessions', () => handleSessionCommand(args));
            return;
          }
          await setReportPanel('sessions', 'Sessions', async () => renderSessionList(await options.listSessions()));
          return;
        }
        if (command === 'resume') {
          const id = args[0];
          if (!id) {
            setPanel({ panel: 'resume', title: 'Resume', body: 'Usage: /resume <session-id>' });
            setActivePanel('resume');
            return;
          }
          const resumed = await options.resumeSession(id);
          setActiveSession({ sessionId: resumed.sessionId, messages: resumed.messages });
          setLastSessionId(resumed.sessionId);
          setPanel({ panel: 'resume', title: 'Resume', body: renderResumeSummary(resumed) });
          setActivePanel('resume');
          setStatus(`Attached ${resumed.sessionId}`);
          return;
        }
        if (command === 'rename') {
          const id = currentSessionId(activeSession, lastSessionId);
          const name = args.join(' ').trim();
          if (!id) {
            setPanel({ panel: 'sessions', title: 'Sessions', body: 'No active session. Usage: /rename <name>' });
            setActivePanel('sessions');
            return;
          }
          if (!name) {
            setPanel({ panel: 'sessions', title: 'Sessions', body: 'Usage: /rename <name>' });
            setActivePanel('sessions');
            return;
          }
          await setReportPanel('sessions', 'Sessions', () => runSessionAction({ action: 'rename', id, name }));
          return;
        }
        if (command === 'trace') {
          const id = args[0] ?? currentSessionId(activeSession, lastSessionId);
          if (!id) {
            setPanel({ panel: 'trace', title: 'Trace', body: 'No active session. Usage: /trace <session-id>' });
            setActivePanel('trace');
            return;
          }
          await setReportPanel('trace', 'Trace', () => options.traceReport(id));
          return;
        }
        if (command === 'context') {
          const task = args.join(' ').trim();
          if (!task) {
            setPanel({ panel: 'context', title: 'Context', body: 'Usage: /context <task>' });
            setActivePanel('context');
            return;
          }
          await setReportPanel('context', 'Context', () => options.contextReport(task));
          return;
        }
        if (command === 'mcp') {
          await setReportPanel('mcp', 'MCP', options.mcpReport);
          return;
        }
        if (command === 'plugins') {
          await setReportPanel('plugins', 'Plugins', options.pluginsReport);
          return;
        }
        if (command === 'models') {
          await setReportPanel('models', 'Models', options.modelsReport);
          return;
        }
        if (command === 'tasks') {
          await setReportPanel('tasks', 'Tasks', options.tasksReport);
          await refreshTasks();
          return;
        }
        if (command === 'checkpoints') {
          const [action, id] = args;
          if (action === 'restore') {
            if (!id) {
              setPanel({ panel: 'checkpoints', title: 'Checkpoints', body: 'Usage: /checkpoints restore <checkpoint-id>' });
              setActivePanel('checkpoints');
              return;
            }
            if (!options.restoreCheckpoint) {
              setPanel({ panel: 'checkpoints', title: 'Checkpoints', body: 'Checkpoint restore is not available in this runtime.' });
              setActivePanel('checkpoints');
              return;
            }
            await setReportPanel('checkpoints', 'Checkpoints', () => options.restoreCheckpoint!(id));
            return;
          }
          if (action === 'show') {
            if (!id) {
              setPanel({ panel: 'checkpoints', title: 'Checkpoints', body: 'Usage: /checkpoints show <checkpoint-id>' });
              setActivePanel('checkpoints');
              return;
            }
            if (!options.checkpointsReport) {
              setPanel({ panel: 'checkpoints', title: 'Checkpoints', body: 'Checkpoints are not available in this runtime.' });
              setActivePanel('checkpoints');
              return;
            }
            await setReportPanel('checkpoints', 'Checkpoints', () => options.checkpointsReport!(id));
            return;
          }
          if (action === 'diff') {
            if (!id) {
              setPanel({ panel: 'checkpoints', title: 'Checkpoints', body: 'Usage: /checkpoints diff <checkpoint-id|latest>' });
              setActivePanel('checkpoints');
              return;
            }
            if (!options.checkpointDiffReport) {
              setPanel({ panel: 'checkpoints', title: 'Checkpoints', body: 'Checkpoint diff is not available in this runtime.' });
              setActivePanel('checkpoints');
              return;
            }
            await setReportPanel('checkpoints', 'Checkpoints', () => options.checkpointDiffReport!(id));
            return;
          }
          if (!options.checkpointsReport) {
            setPanel({ panel: 'checkpoints', title: 'Checkpoints', body: 'Checkpoints are not available in this runtime.' });
            setActivePanel('checkpoints');
            return;
          }
          await setReportPanel('checkpoints', 'Checkpoints', () => options.checkpointsReport!());
          return;
        }
        if (command === 'agents') {
          const [action, ...rest] = args;
          if (action === 'profiles') {
            if (!options.agentProfilesReport) {
              setPanel({ panel: 'agents', title: 'Agent Profiles', body: 'Agent profiles are not available in this runtime.' });
              setActivePanel('agents');
              return;
            }
            await setReportPanel('agents', 'Agent Profiles', async () => {
              const profiles = await options.agentProfilesReport!();
              setSubagentNames(parseSubagentProfileNames(profiles));
              return profiles;
            });
            return;
          }
          if (action === 'run') {
            if (!options.runAgents) {
              setPanel({ panel: 'agents', title: 'Agents', body: 'Agent teams are not available in this runtime.' });
              setActivePanel('agents');
              return;
            }
            let parsed;
            try {
              parsed = parseAgentsRunArgs(rest);
            } catch (error) {
              setPanel({ panel: 'agents', title: 'Agents', body: errorMessage(error) });
              setActivePanel('agents');
              return;
            }
            const task = parsed.task;
            if (!task) {
              setPanel({ panel: 'agents', title: 'Agents', body: 'Usage: /agents run [--agents ExploreAgent,ReviewAgent] <task>' });
              setActivePanel('agents');
              return;
            }
            await setReportPanel('agents', 'Agents', () => options.runAgents!(task, parsed.agents));
            await refreshTasks();
            return;
          }
          if (action === 'cancel') {
            const id = rest[0];
            if (!id) {
              setPanel({ panel: 'agents', title: 'Agents', body: 'Usage: /agents cancel <task-id>' });
              setActivePanel('agents');
              return;
            }
            if (!options.cancelAgentTask) {
              setPanel({ panel: 'agents', title: 'Agents', body: 'Agent cancellation is not available in this runtime.' });
              setActivePanel('agents');
              return;
            }
            await setReportPanel('agents', 'Agents', () => options.cancelAgentTask!(id));
            await refreshTasks();
            return;
          }
          if (action === 'compare') {
            const id = rest[0];
            if (!id) {
              setPanel({ panel: 'agents', title: 'Agents', body: 'Usage: /agents compare <task-id>' });
              setActivePanel('agents');
              return;
            }
            await setReportPanel('agents', 'Agents', () => (options.agentsReport ? options.agentsReport(id, 'compare') : options.tasksReport()));
            return;
          }
          if (action === 'show') {
            const id = rest[0];
            if (!id) {
              setPanel({ panel: 'agents', title: 'Agents', body: 'Usage: /agents show <task-id>' });
              setActivePanel('agents');
              return;
            }
            await setReportPanel('agents', 'Agents', () => (options.agentsReport ? options.agentsReport(id) : options.tasksReport()));
            return;
          }
          await setReportPanel('agents', 'Agents', options.agentsReport ?? options.tasksReport);
          await refreshTasks();
          return;
        }
        if (command === 'sandbox') {
          const action = args[0];
          if (action && !['enable', 'disable', 'status', 'verify'].includes(action)) {
            setPanel({ panel: 'sandbox', title: 'Sandbox', body: 'Usage: /sandbox [enable|disable|status|verify]' });
            setActivePanel('sandbox');
            return;
          }
          if (!options.sandboxReport) {
            setPanel({ panel: 'sandbox', title: 'Sandbox', body: 'Sandbox controls are not available in this runtime.' });
            setActivePanel('sandbox');
            return;
          }
          await setReportPanel('sandbox', 'Sandbox', () => options.sandboxReport!(action as 'enable' | 'disable' | 'status' | 'verify' | undefined));
          return;
        }
        if (command === 'permissions') {
          await setReportPanel('permissions', 'Permissions', () => handlePermissionCommand(args));
          return;
        }
        if (command === 'memory') {
          await setReportPanel('memory', 'Memory', options.memoryReport);
          return;
        }
        if (command === 'cost') {
          const id = args[0] ?? currentSessionId(activeSession, lastSessionId);
          if (!id) {
            setPanel({ panel: 'cost', title: 'Cost', body: 'No active session. Usage: /cost <session-id>' });
            setActivePanel('cost');
            return;
          }
          await setReportPanel('cost', 'Cost', () => options.costReport(id));
          return;
        }
        setStatus(`Unknown command: /${command}`);
      } catch (error) {
        setStatus('Command failed');
        setPanel({ panel: activePanel, title: 'Error', body: errorMessage(error) });
      }
    },
    [activePanel, activeSession, exit, handlePermissionCommand, handleSessionCommand, lastSessionId, options, refreshTasks, runSessionAction, setReportPanel, snapshot, stopActiveRun, timeline],
  );

  const resolveActiveSession = useCallback(async (): Promise<ActiveTuiSession | undefined> => {
    if (!activeSession) return undefined;
    if (activeSession.messages) return activeSession;
    const resumed = await options.resumeSession(activeSession.sessionId);
    const next = { sessionId: resumed.sessionId, messages: resumed.messages };
    setActiveSession(next);
    return next;
  }, [activeSession, options]);

  const runAgentTurn = useCallback(
    async (agentInput: Pick<TuiAgentInput, 'mode' | 'task'>) => {
      const controller = new AbortController();
      const startedAt = Date.now();
      const thinkingId = `thinking-${startedAt}`;
      activeRunControllerRef.current = controller;
      setIsRunning(true);
      setRunStartedAtMs(startedAt);
      setThinkingNowMs(startedAt);
      setStatus(`Running ${agentInput.mode}`);
      setActiveTask(agentInput.task);
      appendTimeline({ role: 'user', text: agentInput.task });
      appendTimeline({ id: thinkingId, role: 'event', text: formatThinkingStatus(startedAt, startedAt) });
      let streamedAssistantText = false;
      try {
        const active = await resolveActiveSession();
        const result = await options.runAgent({
          ...agentInput,
          ...(active ? { sessionId: active.sessionId } : {}),
          ...(active?.messages?.length ? { initialMessages: active.messages } : {}),
          signal: controller.signal,
          onEvent: async (event) => {
            if (event.type === 'assistant_text' && typeof event.content === 'string') {
              streamedAssistantText = true;
              appendAssistantText(event.content);
              return;
            }
            const rendered = formatTuiEvent(event);
            if (rendered) appendTimeline({ role: 'event', text: rendered });
          },
        });
        if (!streamedAssistantText) appendTimeline({ role: 'assistant', text: result.summary });
        replaceTimelineItem(thinkingId, { role: 'event', text: renderRunActivitySummary(result.events, Date.now() - startedAt) });
        setLastSessionId(result.sessionId);
        setActiveSession({ sessionId: result.sessionId });
        setStatus(controller.signal.aborted ? `Stopped ${result.sessionId}` : `Session ${result.sessionId}`);
        setPanel({ panel: 'timeline', title: 'Timeline', body: controller.signal.aborted ? 'Agent turn stopped.' : 'Agent turn complete. Use /trace or /cost for details.' });
        setActivePanel('timeline');
        await refreshTasks();
      } catch (error) {
        replaceTimelineItem(thinkingId, { role: 'event', text: renderRunActivitySummary([], Date.now() - startedAt) });
        appendTimeline({ role: 'system', text: errorMessage(error) });
        setStatus('Agent failed');
      } finally {
        if (activeRunControllerRef.current === controller) activeRunControllerRef.current = undefined;
        setRunStartedAtMs(undefined);
        setIsRunning(false);
      }
    },
    [appendAssistantText, appendTimeline, options, refreshTasks, replaceTimelineItem, resolveActiveSession],
  );

  const submitLine = useCallback(
    async (line: string) => {
      const submitted = line.trim();
      if (!submitted) {
        setStatus('Enter a prompt or /help');
        return;
      }
      setHistory((current) => [...current, submitted].slice(-80));
      setHistoryIndex(undefined);
      const parsed = parseTuiInput(submitted, lastPlanTask);
      if (parsed.kind === 'empty') {
        setStatus('Enter a prompt or /help');
        return;
      }
      if (parsed.kind === 'control') {
        await runControlCommand(parsed.command, parsed.args);
        return;
      }
      if (parsed.kind === 'agent_mention') {
        if (!options.runAgents) {
          setPanel({ panel: 'agents', title: 'Agents', body: 'Agent teams are not available in this runtime.' });
          setActivePanel('agents');
          return;
        }
        setActiveTask(`@${parsed.agents.join(',')} ${parsed.task}`);
        appendTimeline({ role: 'user', text: `@${parsed.agents.join(',')} ${parsed.task}` });
        await setReportPanel('agents', 'Agents', () => options.runAgents!(parsed.task, parsed.agents));
        await refreshTasks();
        return;
      }
      if (parsed.mode === 'plan') setLastPlanTask(parsed.task);
      await runAgentTurn({ mode: parsed.mode, task: parsed.task });
    },
    [appendTimeline, lastPlanTask, options, refreshTasks, runAgentTurn, runControlCommand, setReportPanel],
  );

  useInput(
    (value, key) => {
      if (key.ctrl && value === 'c') {
        if (isRunning) {
          stopActiveRun();
          return;
        }
        exit();
        return;
      }
      const scrollActions = parseTerminalScrollActions(value);
      if (scrollActions.length > 0) {
        lastMouseDragYRef.current = undefined;
        setTimelineScrollOffset((current) => {
          let next = current;
          for (const action of scrollActions) {
            next = adjustTimelineScrollOffset(next, action, totalTimelineLines, timelineLimit);
          }
          return next;
        });
        setStatus(scrollActions.at(-1) === 'wheel-up' ? 'Timeline scrolled up' : 'Timeline scrolled down');
        return;
      }
      const mouseEvents = parseSgrMouseEvents(value);
      if (mouseEvents.length > 0) {
        for (const mouseEvent of mouseEvents) {
          if (mouseEvent.kind === 'press') {
            lastMouseDragYRef.current = mouseEvent.y;
            continue;
          }
          if (mouseEvent.kind === 'release') {
            lastMouseDragYRef.current = undefined;
            continue;
          }
          if (mouseEvent.kind === 'drag') {
            const previousY = lastMouseDragYRef.current ?? mouseEvent.y;
            const delta = mouseEvent.y - previousY;
            lastMouseDragYRef.current = mouseEvent.y;
            if (delta !== 0) {
              const action = delta > 0 ? 'wheel-up' : 'wheel-down';
              const steps = Math.min(12, Math.abs(delta));
              setTimelineScrollOffset((current) => {
                let next = current;
                for (let index = 0; index < steps; index += 1) {
                  next = adjustTimelineScrollOffset(next, action, totalTimelineLines, timelineLimit);
                }
                return next;
              });
              setStatus(delta > 0 ? 'Timeline dragged down' : 'Timeline dragged up');
            }
          }
        }
        return;
      }
      if (isSgrMouseEvent(value)) {
        return;
      }
      if (approval) {
        const decision = approvalDecisionFromKey(value);
        if (!decision) return;
        if (decision.type === 'show_diff') {
          setApproval({ ...approval, showDiff: true });
          return;
        }
        approval.resolve(decision);
        setApproval(undefined);
        setStatus(decision.type === 'deny' ? `Denied ${approval.request.tool}` : `Allowed ${approval.request.tool}`);
        return;
      }
      if (key.pageUp || (key.ctrl && value === 'u')) {
        setTimelineScrollOffset((current) => adjustTimelineScrollOffset(current, 'page-up', totalTimelineLines, timelineLimit));
        setStatus('Timeline scrolled up');
        return;
      }
      if (key.pageDown || (key.ctrl && value === 'd')) {
        setTimelineScrollOffset((current) => adjustTimelineScrollOffset(current, 'page-down', totalTimelineLines, timelineLimit));
        setStatus('Timeline scrolled down');
        return;
      }
      if (key.home) {
        setTimelineScrollOffset((current) => adjustTimelineScrollOffset(current, 'top', totalTimelineLines, timelineLimit));
        setStatus('Timeline top');
        return;
      }
      if (key.end) {
        setTimelineScrollOffset((current) => adjustTimelineScrollOffset(current, 'bottom', totalTimelineLines, timelineLimit));
        setStatus('Timeline bottom');
        return;
      }
      if (isRunning) {
        if (key.escape) stopActiveRun();
        return;
      }
      if (shouldCyclePermissionMode(value, key)) {
        void cyclePermissionMode();
        return;
      }
      const menuItems = key.upArrow || key.downArrow ? completionMenuItems(input, completionIndex, subagentNames, filePaths) : [];
      if (
        (key.upArrow || key.downArrow) &&
        shouldArrowKeyScrollTimeline({ input, menuItems: menuItems.length, totalTimelineLines, timelineLimit })
      ) {
        const action = key.upArrow ? 'wheel-up' : 'wheel-down';
        setTimelineScrollOffset((current) => adjustTimelineScrollOffset(current, action, totalTimelineLines, timelineLimit));
        setStatus(action === 'wheel-up' ? 'Timeline scrolled up' : 'Timeline scrolled down');
        return;
      }
      if (key.return || /[\r\n]/.test(value)) {
        const rawSubmitted = `${input}${value.split(/[\r\n]/, 1)[0] ?? ''}`;
        const enterAction = resolveInkEnterAction(rawSubmitted, completionIndex);
        if (enterAction.action === 'accept') {
          setInput(enterAction.line);
          setCompletionIndex(0);
          setStatus(`Selected ${enterAction.selected}`);
          return;
        }
        const submitted = enterAction.line;
        setInput('');
        setCompletionIndex(0);
        void submitLine(submitted);
        return;
      }
      if (key.tab) {
        const completed = completeInkInput(input, completionIndex, { subagentNames, filePaths });
        if (completed.completions.length > 0) {
          setInput(completed.line);
          setCompletionIndex(0);
          setStatus(`Completed ${completed.selected}`);
        }
        return;
      }
      if (key.backspace || key.delete) {
        setInput((current) => current.slice(0, -1));
        setCompletionIndex(0);
        return;
      }
      if (key.escape) {
        setInput('');
        setCompletionIndex(0);
        setStatus('Input cleared');
        return;
      }
      if (key.upArrow) {
        if (menuItems.length > 0) {
          setCompletionIndex((current) => (current <= 0 ? menuItems.length - 1 : current - 1));
          return;
        }
        setHistoryIndex((current) => {
          const next = current === undefined ? history.length - 1 : Math.max(0, current - 1);
          if (history[next]) setInput(history[next]);
          setCompletionIndex(0);
          return history[next] ? next : current;
        });
        return;
      }
      if (key.downArrow) {
        if (menuItems.length > 0) {
          setCompletionIndex((current) => (current + 1) % menuItems.length);
          return;
        }
        setHistoryIndex((current) => {
          if (current === undefined) return current;
          const next = current + 1;
          if (next >= history.length) {
            setInput('');
            setCompletionIndex(0);
            return undefined;
          }
          setInput(history[next] ?? '');
          setCompletionIndex(0);
          return next;
        });
        return;
      }
      if (value) {
        setInput((current) => `${current}${value}`);
        setCompletionIndex(0);
      }
    },
    { isActive: true },
  );

  const header = useMemo(() => buildInkHeader(snapshot ?? fallbackSnapshot(), version), [snapshot, version]);
  const panelLines = mainLayout.showRightPanel ? renderPanelViewportLines(panel.body, panelLimit, Math.max(8, rightPanelWidth - 1)) : [];
  const inputRule = buildInputRule(Math.max(8, columns - 2));
  const permissionStatus = formatPermissionStatus(snapshot ?? fallbackSnapshot());
  const inputRow = calculateInputRow({
    mainContentRows,
    commandMenuItems: commandMenu.length,
    inlineCompletionItems: inlineCompletionMenu.length,
  });
  setCursorPosition(calculateInputCursorPosition({ input, rows, columns, hasTrailingTaskLine, inputRow }));
  const timelineHint =
    totalTimelineLines > timelineLimit
      ? timelineScrollOffset > 0
        ? `Scrolled ${timelineScrollOffset} up · End`
        : 'PgUp scrolls'
      : undefined;
  const sectionStatus = isRunning && runStartedAtMs !== undefined ? formatThinkingStatus(runStartedAtMs, thinkingNowMs) : status;

  return (
    <Box flexDirection="column" height={Math.max(rows, 1)} width={columns}>
      <Header header={header} />
      <SectionBar title="Continue Current Task" right={sectionStatus} />
      <Box height={mainContentRows} flexShrink={1} flexDirection="row" columnGap={mainLayout.columnGap} paddingX={1} overflowY="hidden">
        <Box flexDirection="column" flexGrow={2} flexShrink={1} overflowY="hidden">
          <Box marginBottom={1} justifyContent="space-between">
            <Text dimColor>{isRunning ? 'Thinking...' : timeline.length ? `Recent activity (${timeline.length})` : 'No activity yet'}</Text>
            {timelineHint ? <Text dimColor>{timelineHint}</Text> : null}
          </Box>
          <Box flexDirection="column" flexGrow={1} flexShrink={1} justifyContent={timelineBodyJustify(visibleTimeline.length, timelineLimit)} overflowY="hidden">
            {visibleTimeline.length ? (
              visibleTimeline.map((item, index) => (
                <Text key={`${index}-${item.role}`} color={timelineColor(item.role)} wrap="truncate-end">
                  {item.text}
                </Text>
              ))
            ) : (
              <Text dimColor>Type a prompt, /plan &lt;task&gt;, or /palette.</Text>
            )}
          </Box>
        </Box>
        {mainLayout.showRightPanel ? (
          <Box flexDirection="column" width={rightPanelWidth} overflowY="hidden">
            <SectionBar title={panel.title} right={activePanel} compact />
            {panelLines.map((line, index) => (
              <Text key={`${panel.panel}-${index}`} color={lineColor(line)} wrap="truncate-end">
                {line || ' '}
              </Text>
            ))}
          </Box>
        ) : null}
      </Box>
      {approval ? <ApprovalModal request={approval.request} showDiff={approval.showDiff} /> : null}
      <BottomBar
        input={input}
        activeTask={activeTask}
        taskSummary={taskSummary}
        completions={completions}
        commandMenu={commandMenu}
        inlineCompletionMenu={inlineCompletionMenu}
        inputRule={inputRule}
        permissionStatus={permissionStatus}
        isRunning={isRunning}
      />
    </Box>
  );
}

function Header({ header }: { header: ReturnType<typeof buildInkHeader> }): React.JSX.Element {
  const [primary, secondary] = formatInkHeaderLines(header);
  return (
    <Box flexDirection="column" paddingX={1}>
      <Text bold wrap="truncate-end">
        {primary}
      </Text>
      <Text dimColor wrap="truncate-end">
        {secondary}
      </Text>
    </Box>
  );
}

function SectionBar({ title, right, compact = false }: { title: string; right?: string; compact?: boolean }): React.JSX.Element {
  return (
    <Box justifyContent="space-between" paddingX={compact ? 0 : 1} marginBottom={compact ? 1 : 0}>
      <Text backgroundColor="gray" color="black" bold wrap="truncate-end">
        {'>'} {title}
      </Text>
      {right ? (
        <Text backgroundColor="gray" color="black" wrap="truncate-end">
          {right}
        </Text>
      ) : null}
    </Box>
  );
}

function ApprovalModal({ request, showDiff }: { request: ApprovalRequest; showDiff: boolean }): React.JSX.Element {
  return (
    <Box flexDirection="column" paddingX={1} borderStyle="single" borderColor="yellow">
      {renderApprovalLines(request, showDiff).map((line, index) => (
        <Text key={`${request.tool}-${index}`} color={index === 0 ? 'yellow' : undefined} bold={index === 0} wrap="truncate-end">
          {line || ' '}
        </Text>
      ))}
    </Box>
  );
}

function BottomBar({
  input,
  activeTask,
  taskSummary,
  completions,
  commandMenu,
  inlineCompletionMenu,
  inputRule,
  permissionStatus,
  isRunning,
}: {
  input: string;
  activeTask: string;
  taskSummary: InkTaskSummary;
  completions: string[];
  commandMenu: InkSlashCommandMenuItem[];
  inlineCompletionMenu: InkInlineCompletionMenuItem[];
  inputRule: string;
  permissionStatus: string;
  isRunning: boolean;
}): React.JSX.Element {
  return (
    <Box flexDirection="column">
      {commandMenu.length ? <SlashCommandMenu items={commandMenu} /> : null}
      {!commandMenu.length && inlineCompletionMenu.length ? <InlineCompletionMenu items={inlineCompletionMenu} /> : null}
      <Text dimColor>{inputRule}</Text>
      <Box paddingX={1}>
        <Text bold>{'>'}</Text>
        <Text> </Text>
        <Text>{input || ' '}</Text>
      </Box>
      <Text dimColor>{inputRule}</Text>
      {completions.length && !commandMenu.length && !inlineCompletionMenu.length ? (
        <Box paddingX={1}>
          <Text dimColor>Tab </Text>
          <Text>{completions.join('  ')}</Text>
        </Box>
      ) : isRunning ? (
        <Box paddingX={1}>
          <Text dimColor>Esc or Ctrl+C stops the current run</Text>
        </Box>
      ) : (
        <Box justifyContent="space-between" paddingX={1}>
          <Box>
            <Text color="magenta">{'>>'} </Text>
            <Text color="magenta">{permissionStatus}</Text>
            <Text dimColor> · shift+tab cycles mode</Text>
          </Box>
          <Text dimColor wrap="truncate-end">
            {formatTaskSummary(taskSummary)}
          </Text>
        </Box>
      )}
      {taskSummary.activeTitle ? (
        <Box paddingX={1}>
          <Text dimColor wrap="truncate-end">
            {formatActiveTaskTitle(taskSummary.activeTitle)}
          </Text>
        </Box>
      ) : activeTask && isRunning ? (
        <Box paddingX={1}>
          <Text dimColor wrap="truncate-end">
            {activeTask}
          </Text>
        </Box>
      ) : null}
    </Box>
  );
}

function completionMenuItems(
  input: string,
  completionIndex: number,
  subagentNames: string[],
  filePaths: string[],
): Array<InkSlashCommandMenuItem | InkInlineCompletionMenuItem> {
  const commandMenu = buildSlashCommandMenu(input, Number.MAX_SAFE_INTEGER, completionIndex);
  if (commandMenu.length > 0) return commandMenu;
  return buildInlineCompletionMenu(input, { subagentNames, filePaths }, Number.MAX_SAFE_INTEGER, completionIndex);
}

function calculateInputRow(input: { mainContentRows: number; commandMenuItems: number; inlineCompletionItems: number }): number {
  const headerRows = 2;
  const sectionBarRows = 1;
  const slashMenuRows = input.commandMenuItems > 0 ? input.commandMenuItems + 3 : 0;
  const inlineMenuRows = input.commandMenuItems === 0 && input.inlineCompletionItems > 0 ? input.inlineCompletionItems + 1 : 0;
  const topInputRuleRows = 1;
  return headerRows + sectionBarRows + input.mainContentRows + slashMenuRows + inlineMenuRows + topInputRuleRows;
}

function SlashCommandMenu({ items }: { items: InkSlashCommandMenuItem[] }): React.JSX.Element {
  return (
    <Box flexDirection="column" paddingX={2} marginBottom={1}>
      <Box marginBottom={1}>
        <Text bold>Commands</Text>
      </Box>
      {items.map((item) => (
        <Box key={item.command}>
          <Box width={32}>
            <Text color={item.selected ? 'blue' : undefined} bold={item.selected}>
              {item.command}
            </Text>
          </Box>
          <Text color={item.selected ? 'blue' : 'gray'} wrap="truncate-end">
            {item.description || ' '}
          </Text>
        </Box>
      ))}
    </Box>
  );
}

function InlineCompletionMenu({ items }: { items: InkInlineCompletionMenuItem[] }): React.JSX.Element {
  return (
    <Box flexDirection="column" paddingX={2} marginBottom={1}>
      {items.map((item, index) => (
        <Box key={item.value}>
          <Box width={6}>
            <Text dimColor>{index === 0 ? 'Tab' : ' '}</Text>
          </Box>
          <Text color={item.selected ? 'blue' : undefined} bold={item.selected} wrap="truncate-end">
            {item.value}
          </Text>
        </Box>
      ))}
    </Box>
  );
}

function currentSessionId(activeSession: ActiveTuiSession | undefined, lastSessionId: string | undefined): string | undefined {
  return activeSession?.sessionId ?? lastSessionId;
}

function timelineColor(role: TuiTimelineItem['role']): string | undefined {
  if (role === 'assistant') return 'white';
  if (role === 'user') return 'cyan';
  if (role === 'event') return 'gray';
  return 'yellow';
}

function lineColor(line: string): string | undefined {
  if (line.endsWith(':')) return 'cyan';
  if (line.trim().startsWith('/')) return 'green';
  return undefined;
}

function fallbackSnapshot(): TuiSnapshot {
  return {
    workspace: process.cwd(),
    provider: 'unknown',
    model: 'unknown',
    sandbox: 'unknown',
    permissionMode: undefined,
    sessions: 0,
    mcpServers: 0,
    plugins: 0,
  };
}

function cleanText(text: string): string {
  return normalizeAssistantText(text).replace(/\r\n/g, '\n').trim();
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
