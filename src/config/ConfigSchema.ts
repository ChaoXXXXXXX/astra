import { z } from 'zod';

export const ProviderSchema = z.enum(['anthropic', 'openai', 'openaiCompat', 'local', 'mock']);

export const ConfigSchema = z.object({
  version: z.literal(1),
  model: z.object({
    provider: ProviderSchema,
    name: z.string(),
    apiKeyEnv: z.string().optional(),
    baseUrl: z.string().optional(),
    maxTokens: z.number().int().positive(),
    temperature: z.number().min(0).max(2),
    stream: z.boolean(),
  }),
  fallbackModels: z
    .array(
      z.object({
        provider: ProviderSchema,
        name: z.string(),
        baseUrl: z.string().optional(),
        apiKeyEnv: z.string().optional(),
      }),
    )
    .default([]),
  prompt: z
    .object({
      profile: z.string(),
      version: z.string(),
      appendSystemPrompt: z.string().optional(),
    })
    .default({ profile: 'default', version: '1' }),
  cost: z
    .object({
      currency: z.string(),
      pricing: z.array(
        z.object({
          provider: ProviderSchema,
          model: z.string(),
          inputPerMillion: z.number().nonnegative(),
          outputPerMillion: z.number().nonnegative(),
        }),
      ),
    })
    .default({ currency: 'USD', pricing: [] }),
  workspace: z.object({
    root: z.string(),
    respectGitignore: z.boolean(),
    vibeIgnoreFile: z.string(),
    maxFileBytes: z.number().int().positive(),
    maxReadLines: z.number().int().positive(),
    allowSymlinks: z.boolean(),
    denyFiles: z.array(z.string()),
    additionalDirectories: z.array(z.string()).default([]),
  }),
  context: z.object({
    tokenBudget: z.number().int().positive(),
    repoTreeMaxDepth: z.number().int().positive(),
    grepMaxResults: z.number().int().positive(),
    fileSummaryCache: z.boolean(),
    symbolIndex: z.boolean(),
    compactWhenOverPercent: z.number().int().positive(),
    includeGitStatus: z.boolean(),
    includeRecentDiff: z.boolean(),
  }),
  permissions: z.object({
    mode: z.enum(['ask', 'accept-edits', 'auto-sandbox', 'yolo']),
    autoAllowTools: z.array(z.string()),
    askBeforeTools: z.array(z.string()),
    denyTools: z.array(z.string()),
    commandPolicy: z.object({
      autoAllowReadOnly: z.array(z.string()),
      ask: z.array(z.string()),
      denyPatterns: z.array(z.string()),
    }),
  }),
  verification: z.object({
    autoDetect: z.boolean(),
    maxRepairRounds: z.number().int().nonnegative(),
    commandTimeoutSeconds: z.number().int().positive(),
    preferProjectTestCommand: z.boolean(),
  }),
  patch: z.object({
    strategy: z.literal('unified-diff'),
    applyWithGit: z.boolean(),
    allowFuzzyApply: z.boolean(),
    alwaysShowDiffBeforeApply: z.boolean(),
    createCheckpointBeforeApply: z.boolean(),
  }),
  memory: z.object({
    projectFile: z.string(),
    learnedMemoryFile: z.string(),
    askBeforeWritingMemory: z.boolean(),
  }),
  skills: z.object({
    enabled: z.boolean(),
    projectDir: z.string(),
    userDir: z.string(),
    autoLoadRelevant: z.boolean(),
  }),
  hooks: z.object({
    configFile: z.string(),
    enabled: z.boolean(),
  }),
  sessions: z.object({
    dir: z.string(),
    tracesDir: z.string(),
    autoSave: z.boolean(),
    compactOldToolResults: z.boolean(),
  }),
  sandbox: z.object({
    enabled: z.boolean(),
    provider: z.literal('docker'),
    image: z.string(),
    mountWorkspace: z.boolean(),
    workspaceMountPath: z.string().default('/workspace'),
    network: z.literal('none').default('none'),
    runAsCurrentUser: z.boolean().default(true),
    failClosed: z.boolean().default(true),
  }),
});

export type VibeConfig = z.infer<typeof ConfigSchema>;
