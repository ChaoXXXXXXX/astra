import { createInterface } from 'node:readline/promises';
import type { Readable, Writable } from 'node:stream';
import type { AgentRunnerResult } from '../../agent/AgentRunner.js';
import { parseSubagentMention } from '../../agent/SubagentMention.js';
import type { SubagentName } from '../../agent/SubagentRunner.js';
import type { SessionEvent } from '../../session/Session.js';
import type { SessionMode } from '../../session/Session.js';
import { formatAgentEvent } from '../ui/AgentEventFormatter.js';
import { renderMarkdown, StreamingMarkdownRenderer } from '../ui/markdown.js';
import { renderRunActivitySummary } from '../ui/RunActivitySummary.js';
import { commandFromInput, completeChatInput } from './ChatCommandRouter.js';

export interface ChatSessionOptions {
  lines?: string[];
  input?: Readable;
  output?: Writable;
  write?: (message: string) => void;
  writeRaw?: (message: string) => void;
  installInterruptHandler?: (handler: () => void) => () => void;
  runAgent: (input: {
    mode: SessionMode;
    task: string;
    onEvent?: (event: SessionEvent) => void | Promise<void>;
    signal?: AbortSignal;
  }) => Promise<AgentRunnerResult>;
  runAgents?: (task: string, agents?: SubagentName[], signal?: AbortSignal) => Promise<string>;
  undoLastCheckpoint?: (action?: 'preview') => Promise<string>;
  subagentNames?: string[];
}

export class ChatSession {
  private activeInterruptHandler?: () => void;

  constructor(readonly options: ChatSessionOptions) {}

  async run(): Promise<void> {
    const write = this.options.write ?? ((message: string) => this.options.output?.write(`${message}\n`));
    const writeRaw =
      this.options.writeRaw ??
      ((message: string) => {
        if (this.options.output) this.options.output.write(message);
        else write(message);
      });
    write('直接描述你想改什么；输入 /exit 退出。');
    let lastPlanTask: string | undefined;
    for await (const line of this.readLines()) {
      const command = commandFromInput(line, lastPlanTask);
      if (command.exits) {
        write('Bye.');
        return;
      }
      if (command.command === 'undo') {
        if (!this.options.undoLastCheckpoint) {
          write('Undo is not available in this runtime.');
          continue;
        }
        const action = command.task.trim() === 'preview' ? 'preview' : undefined;
        write(renderMarkdown(await this.options.undoLastCheckpoint(action)));
        continue;
      }
      if (!command.task.trim()) {
        write('直接输入你的需求，或者输入 /exit 退出。');
        continue;
      }
      const mention = parseSubagentMention(line);
      if (mention) {
        if (!this.options.runAgents) {
          write('Agent teams are not available in this runtime.');
          continue;
        }
        write('处理中...');
        const summary = await this.runInterruptibleTurn(write, (signal) => this.options.runAgents!(mention.task, mention.agents, signal));
        if (summary) write(renderMarkdown(summary));
        continue;
      }
      if (command.mode === 'plan') lastPlanTask = command.task;
      const streamingMarkdown = new StreamingMarkdownRenderer();
      let assistantTextRendered = false;
      let assistantStreamOpen = false;
      const flushAssistantStream = () => {
        if (!assistantStreamOpen) return;
        const tail = streamingMarkdown.flush();
        if (tail) writeRaw(tail);
        writeRaw('\n');
        assistantStreamOpen = false;
      };
      write('处理中...');
      const startedAt = Date.now();
      const result = await this.runInterruptibleTurn(write, (signal) =>
        this.options.runAgent({
          mode: command.mode,
          task: command.task,
          signal,
          onEvent: async (event) => {
            if (event.type === 'assistant_text') {
              if (typeof event.content !== 'string') return;
              if (!assistantStreamOpen) writeRaw('\n');
              assistantTextRendered = true;
              assistantStreamOpen = true;
              writeRaw(streamingMarkdown.append(event.content));
              return;
            }
            flushAssistantStream();
            const rendered = formatAgentEvent(event);
            if (rendered) write(rendered);
          },
        }),
      );
      if (!result) continue;
      flushAssistantStream();
      if (!assistantTextRendered) {
        write(renderMarkdown(result.summary));
      }
      write(renderRunActivitySummary(result.events, Date.now() - startedAt));
      write(`Session: ${result.sessionId}`);
    }
    write('Bye.');
  }

  private async *readLines(): AsyncIterable<string> {
    if (this.options.lines) {
      for (const line of this.options.lines) yield line;
      return;
    }
    const input = this.options.input ?? process.stdin;
    const output = this.options.output ?? process.stdout;
    const rl = createInterface({
      input,
      output,
      prompt: '> ',
      completer: (line: string): [string[], string] => [completeChatInput(line, { subagentNames: this.options.subagentNames }), line],
    });
    rl.on('SIGINT', () => {
      if (this.activeInterruptHandler) {
        this.activeInterruptHandler();
        return;
      }
      rl.close();
    });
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

  private async runInterruptibleTurn<T>(write: (message: string) => void, run: (signal: AbortSignal) => Promise<T>): Promise<T | undefined> {
    const controller = new AbortController();
    let stopNotified = false;
    const cleanupInterrupt = this.installInterruptHandler(() => {
      if (controller.signal.aborted) return;
      controller.abort();
      if (!stopNotified) {
        write('正在停止当前任务...');
        stopNotified = true;
      }
    });

    try {
      return await run(controller.signal);
    } catch (error) {
      if (controller.signal.aborted || isAbortLikeError(error)) {
        write('当前任务已取消。');
        return undefined;
      }
      throw error;
    } finally {
      cleanupInterrupt();
    }
  }

  private installInterruptHandler(handler: () => void): () => void {
    if (this.options.installInterruptHandler) return this.options.installInterruptHandler(handler);
    const previousHandler = this.activeInterruptHandler;
    this.activeInterruptHandler = handler;
    let processHandler: (() => void) | undefined;
    if (this.isTtyInput()) {
      processHandler = () => handler();
      process.once('SIGINT', processHandler);
    }

    return () => {
      if (processHandler) process.off('SIGINT', processHandler);
      if (this.activeInterruptHandler === handler) this.activeInterruptHandler = previousHandler;
    };
  }

  private isTtyInput(): boolean {
    const input = this.options.input ?? process.stdin;
    return Boolean((input as Readable & { isTTY?: boolean }).isTTY);
  }
}

function isAbortLikeError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error.name === 'AbortError' || /aborted|cancelled|canceled/i.test(error.message);
}
