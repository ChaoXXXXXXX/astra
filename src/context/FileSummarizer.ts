import { createHash } from 'node:crypto';
import { stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ensureDir, readJsonlFile } from '../utils/fs.js';
import type { Workspace } from '../workspace/Workspace.js';
import { SymbolIndexer, type SymbolRecord } from './SymbolIndexer.js';

export interface FileSummary {
  file: string;
  fileHash: string;
  mtimeMs: number;
  summary: string;
  symbols: SymbolRecord[];
  updatedAt: string;
  cacheHit: boolean;
}

type CachedFileSummary = Omit<FileSummary, 'cacheHit'>;

export class FileSummarizer {
  constructor(readonly workspace?: Workspace) {}

  summarize(file: string, content: string): string {
    const symbols = new SymbolIndexer()
      .indexFile(file, content)
      .map((symbol) => symbol.name)
      .slice(0, 8);
    return `${file}: ${symbols.length ? `symbols ${symbols.join(', ')}` : 'no obvious symbols'}`;
  }

  async summarizeFile(file: string): Promise<FileSummary> {
    if (!this.workspace) {
      throw new Error('FileSummarizer.summarizeFile requires a Workspace');
    }

    const content = await this.workspace.readText(file);
    const resolved = this.workspace.resolve(file);
    const metadata = await stat(resolved);
    const fileHash = hash(content);
    const cached = await this.readCache();
    const cacheEntry = cached.find((entry) => entry.file === file && entry.fileHash === fileHash);
    if (cacheEntry) {
      return { ...cacheEntry, cacheHit: true };
    }

    const symbols = new SymbolIndexer().indexFile(file, content);
    const fresh: CachedFileSummary = {
      file,
      fileHash,
      mtimeMs: metadata.mtimeMs,
      summary: this.summarize(file, content),
      symbols,
      updatedAt: new Date().toISOString(),
    };
    await this.writeCache([...cached.filter((entry) => entry.file !== file), fresh]);
    return { ...fresh, cacheHit: false };
  }

  private cacheFile(): string {
    if (!this.workspace) {
      throw new Error('FileSummarizer cache requires a Workspace');
    }
    return path.join(this.workspace.root, '.vibe/cache/file-summaries.jsonl');
  }

  private async readCache(): Promise<CachedFileSummary[]> {
    return readJsonlFile<CachedFileSummary>(this.cacheFile());
  }

  private async writeCache(entries: CachedFileSummary[]): Promise<void> {
    const cacheFile = this.cacheFile();
    await ensureDir(path.dirname(cacheFile));
    const raw = entries.map((entry) => JSON.stringify(entry)).join('\n');
    await writeFile(cacheFile, raw ? `${raw}\n` : '', 'utf8');
  }
}

function hash(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}
