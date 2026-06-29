import type { SessionEvent } from '../session/Session.js';

export interface ModelPricing {
  provider: string;
  model: string;
  inputPerMillion: number;
  outputPerMillion: number;
}

export interface CostConfig {
  currency: string;
  pricing: ModelPricing[];
}

export interface CostEstimate {
  currency: string;
  inputCost: number;
  outputCost: number;
  totalCost: number;
}

export interface UsageForCost {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
}

export interface CostInput {
  provider?: string;
  model: string;
  usage: UsageForCost;
}

export interface CostAggregate {
  currency: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  inputCost: number;
  outputCost: number;
  totalCost: number;
  pricedEvents: number;
  unpricedEvents: number;
}

export class CostEstimator {
  constructor(readonly config: CostConfig) {}

  estimate(input: CostInput): CostEstimate | undefined {
    const pricing = this.findPricing(input.provider, input.model);
    if (!pricing) return undefined;
    const inputTokens = input.usage.inputTokens ?? 0;
    const outputTokens = input.usage.outputTokens ?? 0;
    const inputCost = roundCost((inputTokens / 1_000_000) * pricing.inputPerMillion);
    const outputCost = roundCost((outputTokens / 1_000_000) * pricing.outputPerMillion);
    return {
      currency: this.config.currency,
      inputCost,
      outputCost,
      totalCost: roundCost(inputCost + outputCost),
    };
  }

  aggregateUsageEvents(events: SessionEvent[]): CostAggregate {
    const aggregate: CostAggregate = {
      currency: this.config.currency,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      inputCost: 0,
      outputCost: 0,
      totalCost: 0,
      pricedEvents: 0,
      unpricedEvents: 0,
    };
    for (const event of events) {
      if (event.type !== 'model_usage') continue;
      const usage = usageFromEvent(event);
      aggregate.inputTokens += usage.inputTokens ?? 0;
      aggregate.outputTokens += usage.outputTokens ?? 0;
      aggregate.totalTokens += usage.totalTokens ?? (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0);
      const cost = costFromEvent(event) ?? this.estimate({ provider: stringField(event.provider), model: stringField(event.model) ?? 'unknown', usage });
      if (cost) {
        aggregate.inputCost = roundCost(aggregate.inputCost + cost.inputCost);
        aggregate.outputCost = roundCost(aggregate.outputCost + cost.outputCost);
        aggregate.totalCost = roundCost(aggregate.totalCost + cost.totalCost);
        aggregate.pricedEvents += 1;
      } else {
        aggregate.unpricedEvents += 1;
      }
    }
    return aggregate;
  }

  private findPricing(provider: string | undefined, model: string): ModelPricing | undefined {
    return (
      this.config.pricing.find((entry) => entry.model === model && (!provider || entry.provider === provider)) ??
      this.config.pricing.find((entry) => entry.model === model)
    );
  }
}

export function aggregateUsageEvents(events: SessionEvent[], config: CostConfig = { currency: 'USD', pricing: [] }): CostAggregate {
  return new CostEstimator(config).aggregateUsageEvents(events);
}

export function normalizeUsage(value: unknown): UsageForCost {
  if (!isRecord(value)) return {};
  const inputTokens = numberField(value.inputTokens) ?? numberField(value.input_tokens) ?? numberField(value.prompt_tokens);
  const outputTokens = numberField(value.outputTokens) ?? numberField(value.output_tokens) ?? numberField(value.completion_tokens);
  const totalTokens = numberField(value.totalTokens) ?? numberField(value.total_tokens) ?? sumIfPresent(inputTokens, outputTokens);
  return { inputTokens, outputTokens, totalTokens };
}

function usageFromEvent(event: SessionEvent): UsageForCost {
  return normalizeUsage(event.usage);
}

function costFromEvent(event: SessionEvent): CostEstimate | undefined {
  if (!isRecord(event.cost)) return undefined;
  const currency = typeof event.cost.currency === 'string' ? event.cost.currency : undefined;
  const inputCost = numberField(event.cost.inputCost);
  const outputCost = numberField(event.cost.outputCost);
  const totalCost = numberField(event.cost.totalCost);
  if (!currency || inputCost === undefined || outputCost === undefined || totalCost === undefined) return undefined;
  return { currency, inputCost, outputCost, totalCost };
}

function stringField(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function numberField(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function sumIfPresent(a: number | undefined, b: number | undefined): number | undefined {
  if (a === undefined && b === undefined) return undefined;
  return (a ?? 0) + (b ?? 0);
}

function roundCost(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
