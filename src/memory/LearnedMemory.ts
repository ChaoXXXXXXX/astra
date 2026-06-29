export interface LearnedMemoryEntry {
  type: 'command' | 'convention' | 'lesson';
  content: string;
  confidence: number;
  source: string;
  ts: string;
}
