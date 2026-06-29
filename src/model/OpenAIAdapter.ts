import { OpenAICompatAdapter } from './OpenAICompatAdapter.js';

export class OpenAIAdapter extends OpenAICompatAdapter {
  constructor(options: { name: string; apiKey?: string; baseUrl?: string; stream?: boolean }) {
    super({
      name: options.name,
      apiKey: options.apiKey,
      baseUrl: options.baseUrl ?? 'https://api.openai.com',
      stream: options.stream,
    });
  }
}
