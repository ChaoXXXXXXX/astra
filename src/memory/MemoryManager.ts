import path from 'node:path';
import type { SessionRecord } from '../session/Session.js';
import { readJsonlFile, writeJsonlLine } from '../utils/fs.js';
import { nowIso } from '../utils/time.js';
import type { LearnedMemoryEntry } from './LearnedMemory.js';
import type { MemoryProposal } from './MemoryProposal.js';
import { ScopedMemoryStore } from './ScopedMemoryStore.js';
import { VibeMdLoader } from './VibeMdLoader.js';

export interface MemoryContext {
  projectMemory: string;
  learnedMemory: LearnedMemoryEntry[];
  scopedMemory: string;
}

export class MemoryManager {
  constructor(readonly workspaceRoot: string) {}

  async loadContext(input: { sessionId?: string; agentName?: string } = {}): Promise<MemoryContext> {
    const projectMemory = await new VibeMdLoader(this.workspaceRoot).load();
    const learnedMemory = await readJsonlFile<LearnedMemoryEntry>(this.learnedMemoryFile());
    const scopedMemory = await new ScopedMemoryStore(this.workspaceRoot).loadScopedText(input);
    return { projectMemory, learnedMemory, scopedMemory };
  }

  propose(input: { verificationCommand?: string; conventions?: string[]; sessionId: string }): MemoryProposal[] {
    const proposals: MemoryProposal[] = [];
    if (input.verificationCommand) {
      proposals.push({
        type: 'command',
        content: `Project test command is ${input.verificationCommand}`,
        confidence: 0.95,
        source: 'successful_verification',
      });
    }
    for (const convention of input.conventions ?? []) {
      proposals.push({
        type: 'convention',
        content: convention,
        confidence: 0.85,
        source: input.sessionId,
      });
    }
    return proposals;
  }

  async proposeFromSession(session: SessionRecord): Promise<MemoryProposal[]> {
    const verification = [...session.events]
      .reverse()
      .find((event) => event.type === 'verification' && event.status === 'passed' && typeof event.command === 'string');
    const conventions = extractMemoryLines(session);
    const proposals = this.propose({
      verificationCommand: typeof verification?.command === 'string' ? verification.command : undefined,
      conventions,
      sessionId: session.id,
    });
    const existing = new Set((await this.loadContext()).learnedMemory.map((entry) => entry.content));
    return proposals.filter((proposal) => !existing.has(proposal.content));
  }

  async writeConfirmed(proposals: MemoryProposal[]): Promise<void> {
    for (const proposal of proposals) {
      await writeJsonlLine(this.learnedMemoryFile(), {
        ...proposal,
        ts: nowIso(),
      });
    }
  }

  private learnedMemoryFile(): string {
    return path.join(this.workspaceRoot, '.vibe/learned-memory.jsonl');
  }
}

function extractMemoryLines(session: SessionRecord): string[] {
  return session.events.flatMap((event) => {
    if (event.type !== 'final' && event.type !== 'assistant_text') return [];
    const text = typeof event.summary === 'string' ? event.summary : typeof event.content === 'string' ? event.content : '';
    return text
      .split('\n')
      .map((line) => line.match(/^(?:Memory|Convention):\s*(.+)$/i)?.[1]?.trim())
      .filter((line): line is string => Boolean(line));
  });
}
