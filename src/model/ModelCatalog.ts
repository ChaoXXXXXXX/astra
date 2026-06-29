import type { VibeConfig } from '../config/ConfigSchema.js';

export interface ModelCatalogEntry {
  role: 'primary' | 'fallback';
  provider: string;
  name: string;
  baseUrl?: string;
  apiKeyEnv?: string;
}

export function listConfiguredModels(config: Pick<VibeConfig, 'model' | 'fallbackModels'>): ModelCatalogEntry[] {
  return [
    {
      role: 'primary',
      provider: config.model.provider,
      name: config.model.name,
      baseUrl: config.model.baseUrl,
      apiKeyEnv: config.model.apiKeyEnv,
    },
    ...config.fallbackModels.map((model) => ({
      role: 'fallback' as const,
      provider: model.provider,
      name: model.name,
      baseUrl: model.baseUrl,
      apiKeyEnv: model.apiKeyEnv,
    })),
  ];
}
