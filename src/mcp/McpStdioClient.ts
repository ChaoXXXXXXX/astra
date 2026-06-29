import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import readline from 'node:readline';
import { buildDockerStdioArgs } from '../sandbox/DockerSandbox.js';
import type { McpServerConfig } from './McpConfig.js';

export interface McpTool {
  name: string;
  description?: string;
  inputSchema?: unknown;
}

export interface McpCallResult {
  content?: Array<{ type: string; text?: string; [key: string]: unknown }>;
  isError?: boolean;
  [key: string]: unknown;
}

interface PendingRequest {
  resolve(value: unknown): void;
  reject(error: Error): void;
  timeout: NodeJS.Timeout;
}

export class McpStdioClient {
  private child?: ChildProcessWithoutNullStreams;
  private nextId = 1;
  private pending = new Map<number, PendingRequest>();
  private initialized = false;
  private stderr = '';

  constructor(
    readonly server: McpServerConfig,
    readonly options: { requestTimeoutMs?: number; signal?: AbortSignal } = {},
  ) {}

  async initialize(): Promise<void> {
    if (this.initialized) return;
    this.start();
    await this.request('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'vibecoder-cli', version: '0.1.0' },
    });
    this.notify('notifications/initialized');
    this.initialized = true;
  }

  async listTools(): Promise<McpTool[]> {
    await this.initialize();
    const result = await this.request('tools/list', {});
    return isRecord(result) && Array.isArray(result.tools) ? (result.tools as McpTool[]) : [];
  }

  async callTool(name: string, args: unknown): Promise<McpCallResult> {
    await this.initialize();
    const result = await this.request('tools/call', { name, arguments: args });
    return isRecord(result) ? (result as McpCallResult) : { content: [{ type: 'text', text: JSON.stringify(result) }] };
  }

  async close(): Promise<void> {
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timeout);
      pending.reject(new Error(`MCP client closed before response ${id}`));
    }
    this.pending.clear();
    if (!this.child || this.child.killed) return;
    const child = this.child;
    await new Promise<void>((resolve) => {
      const done = () => resolve();
      child.once('exit', done);
      child.kill();
      setTimeout(done, 500).unref();
    });
  }

  private start(): void {
    if (this.child) return;
    if (this.options.signal?.aborted) throw new Error(`MCP request aborted: ${this.server.name}`);
    const spawnSpec = this.spawnSpec();
    const child = spawn(spawnSpec.command, spawnSpec.args, {
      cwd: spawnSpec.cwd,
      env: spawnSpec.env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.child = child;
    this.options.signal?.addEventListener(
      'abort',
      () => {
        for (const [id, pending] of this.pending) {
          clearTimeout(pending.timeout);
          pending.reject(new Error(`MCP request aborted: ${this.server.name} ${id}`));
        }
        this.pending.clear();
        void this.close();
      },
      { once: true },
    );

    const rl = readline.createInterface({ input: child.stdout });
    rl.on('line', (line) => this.handleLine(line));
    child.stderr.on('data', (chunk) => {
      this.stderr += String(chunk);
    });
    child.once('error', (error) => {
      const message = `MCP server ${this.server.name} failed to start: ${error.message}`;
      for (const pending of this.pending.values()) {
        clearTimeout(pending.timeout);
        pending.reject(new Error(message));
      }
      this.pending.clear();
    });
    child.once('exit', (code, signal) => {
      const message = `MCP server ${this.server.name} exited (${code ?? signal ?? 'unknown'})${this.stderr ? `: ${this.stderr.trim()}` : ''}`;
      for (const pending of this.pending.values()) {
        clearTimeout(pending.timeout);
        pending.reject(new Error(message));
      }
      this.pending.clear();
    });
  }

  private spawnSpec(): { command: string; args: string[]; cwd: string; env: NodeJS.ProcessEnv } {
    if (this.server.sandbox?.enabled) {
      return {
        command: 'docker',
        args: buildDockerStdioArgs({
          config: this.server.sandbox,
          workspaceRoot: this.server.workspaceRoot,
          cwd: this.server.cwd,
          command: this.server.command,
          args: this.server.args,
          env: this.server.env,
        }),
        cwd: this.server.workspaceRoot,
        env: { ...process.env },
      };
    }
    return {
      command: this.server.command,
      args: this.server.args,
      cwd: this.server.cwd,
      env: { ...process.env, ...this.server.env },
    };
  }

  private request(method: string, params: unknown): Promise<unknown> {
    if (this.options.signal?.aborted) return Promise.reject(new Error(`MCP request aborted: ${this.server.name} ${method}`));
    this.start();
    const id = this.nextId++;
    const timeout = setTimeout(() => {
      const pending = this.pending.get(id);
      if (!pending) return;
      this.pending.delete(id);
      pending.reject(new Error(`MCP request timed out: ${this.server.name} ${method}`));
    }, this.options.requestTimeoutMs ?? 10000);
    const promise = new Promise<unknown>((resolve, reject) => {
      this.pending.set(id, { resolve, reject, timeout });
    });
    this.write({ jsonrpc: '2.0', id, method, params });
    return promise;
  }

  private notify(method: string, params?: unknown): void {
    this.write({ jsonrpc: '2.0', method, ...(params === undefined ? {} : { params }) });
  }

  private write(message: unknown): void {
    if (!this.child) throw new Error(`MCP server is not running: ${this.server.name}`);
    this.child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  private handleLine(line: string): void {
    if (!line.trim()) return;
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (!isRecord(message) || typeof message.id !== 'number') return;
    const pending = this.pending.get(message.id);
    if (!pending) return;
    this.pending.delete(message.id);
    clearTimeout(pending.timeout);
    if (isRecord(message.error)) {
      pending.reject(new Error(String(message.error.message ?? `MCP request failed: ${message.id}`)));
      return;
    }
    pending.resolve(message.result);
  }
}

function isRecord(value: unknown): value is Record<string, any> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
