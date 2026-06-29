export class TokenBudget {
  constructor(readonly maxTokens: number) {}

  estimate(text: string): number {
    return Math.ceil(text.length / 4);
  }

  within(text: string): boolean {
    return this.estimate(text) <= this.maxTokens;
  }

  selectWithinBudget<T extends { priority?: number }>(items: T[], textForItem: (item: T) => string): T[] {
    const selected: T[] = [];
    let used = 0;
    const ordered = [...items].sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));

    for (const item of ordered) {
      const tokens = this.estimate(textForItem(item));
      if (tokens > this.maxTokens || used + tokens > this.maxTokens) continue;
      selected.push(item);
      used += tokens;
    }

    return selected;
  }
}
