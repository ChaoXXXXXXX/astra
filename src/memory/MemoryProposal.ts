export interface MemoryProposal {
  type: 'command' | 'convention' | 'lesson';
  content: string;
  confidence: number;
  source: string;
}
