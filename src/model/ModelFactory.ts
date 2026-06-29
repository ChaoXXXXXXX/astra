import type { VibeConfig } from '../config/ConfigSchema.js';
import { AnthropicAdapter } from './AnthropicAdapter.js';
import { LocalAdapter } from './LocalAdapter.js';
import type { ModelAdapter } from './ModelAdapter.js';
import { ModelRouter } from './ModelRouter.js';
import { MockAdapter } from './MockAdapter.js';
import { OpenAIAdapter } from './OpenAIAdapter.js';
import { OpenAICompatAdapter } from './OpenAICompatAdapter.js';

export type ModelFactoryConfig = VibeConfig['model'];
export type FallbackModelFactoryConfig = VibeConfig['fallbackModels'][number];

export function createModelAdapter(config: ModelFactoryConfig): ModelAdapter {
  const apiKey = config.apiKeyEnv ? process.env[config.apiKeyEnv] : undefined;
  if (config.provider === 'mock') return new MockAdapter();
  if (config.provider === 'anthropic') {
    return new AnthropicAdapter({
      name: config.name,
      apiKey,
      baseUrl: config.baseUrl,
    });
  }
  if (config.provider === 'openai') {
    return new OpenAIAdapter({
      name: config.name,
      apiKey,
      baseUrl: config.baseUrl,
      stream: config.stream,
    });
  }
  if (config.provider === 'local') {
    return new LocalAdapter({
      name: config.name,
      apiKey,
      baseUrl: config.baseUrl ?? 'http://localhost:11434',
      stream: config.stream,
    });
  }
  return new OpenAICompatAdapter({
    name: config.name,
    apiKey,
    baseUrl: config.baseUrl ?? 'https://api.deepseek.com',
    stream: config.stream,
  });
}

export function createModelRouter(primary: ModelFactoryConfig, fallbacks: FallbackModelFactoryConfig[] = []): ModelAdapter {
  const entries = [
    { provider: primary.provider, model: createModelAdapter(primary) },
    ...fallbacks.map((fallback) => ({
      provider: fallback.provider,
      model: createModelAdapter({
        ...primary,
        provider: fallback.provider,
        name: fallback.name,
        baseUrl: fallback.baseUrl ?? primary.baseUrl,
        apiKeyEnv: fallback.apiKeyEnv ?? primary.apiKeyEnv,
      }),
    })),
  ];
  return entries.length === 1 ? entries[0].model : new ModelRouter(entries);
}
