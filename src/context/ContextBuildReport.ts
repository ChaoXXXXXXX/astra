import type { MemoryContext } from '../memory/MemoryManager.js';
import type { Skill } from '../skills/Skill.js';
import { emptyContextUsageReport, type ContextUsageReport } from './ContextUsage.js';

export interface ContextBuildReport {
  selectedFiles: Array<{ path: string; reasons: string[] }>;
  packageManager?: string;
  testCommand?: string;
  matchedSkills: Array<{ name: string; reason: string }>;
  memorySources: {
    projectMemory: boolean;
    learnedMemoryCount: number;
  };
  compactSummary: {
    created: boolean;
    reason: string;
  };
  usage: ContextUsageReport;
}

export function createContextBuildReport(input: {
  files: string[];
  packageManager?: string;
  testCommand?: string;
  skills: Skill[];
  memory: MemoryContext;
  compactSummary?: string;
  hadRecentToolResults: boolean;
  usage?: ContextUsageReport;
}): ContextBuildReport {
  return {
    selectedFiles: input.files.slice(0, 20).map((file, index) => ({
      path: file,
      reasons: index === 0 ? ['ranked for task relevance', 'highest priority candidate'] : ['ranked for task relevance'],
    })),
    packageManager: input.packageManager,
    testCommand: input.testCommand,
    matchedSkills: input.skills.map((skill) => ({ name: skill.name, reason: 'matched task, files, or symbols' })),
    memorySources: {
      projectMemory: input.memory.projectMemory.trim().length > 0,
      learnedMemoryCount: input.memory.learnedMemory.length,
    },
    compactSummary: {
      created: Boolean(input.compactSummary),
      reason: input.compactSummary
        ? input.hadRecentToolResults
          ? 'recent tool results provided'
          : 'token budget pressure'
        : 'not needed',
    },
    usage: input.usage ?? emptyContextUsageReport(),
  };
}
