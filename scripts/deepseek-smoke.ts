import {
  createOpenAICompatSmokeModel,
  formatSmokeResult,
  resolveOpenAICompatSmokeConfig,
  runToolCallingSmoke,
} from '../src/smoke/OpenAICompatSmoke.js';

const resolved = resolveOpenAICompatSmokeConfig({
  env: process.env,
  providerPrefix: 'DEEPSEEK',
  defaultModel: 'deepseek-v4-pro',
  defaultBaseUrl: 'https://api.deepseek.com',
});

if (!resolved.ok) {
  console.error(resolved.message);
  process.exit(2);
}

const apiKey = process.env[resolved.config.apiKeyEnv];
if (!apiKey) {
  console.error(`${resolved.config.apiKeyEnv} is not set. Export it before running this smoke test.`);
  process.exit(2);
}

const result = await runToolCallingSmoke({
  model: createOpenAICompatSmokeModel({
    model: resolved.config.model,
    baseUrl: resolved.config.baseUrl,
    apiKey,
  }),
});

console.log(formatSmokeResult(result));
if (!result.ok) process.exit(1);
