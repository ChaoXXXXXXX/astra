export interface PromptConfig {
  profile: string;
  version: string;
  appendSystemPrompt?: string;
}

export interface PromptSectionReport {
  name: string;
  estimatedTokens: number;
}

export interface PromptBuildReport {
  profile: string;
  version: string;
  estimatedTokens: number;
  sections: PromptSectionReport[];
}

export interface PromptBuildResult {
  prompt: string;
  report: PromptBuildReport;
}

export const defaultPromptConfig: PromptConfig = {
  profile: 'default',
  version: '1',
};

export function estimatePromptTokens(value: string): number {
  const trimmed = value.trim();
  if (!trimmed) return 0;
  return Math.max(1, Math.ceil(trimmed.length / 4));
}
