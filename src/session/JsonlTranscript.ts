import { readJsonlFile, writeJsonlLine } from '../utils/fs.js';
import type { SessionEvent } from './Session.js';

export class JsonlTranscript {
  constructor(readonly file: string) {}

  append(event: SessionEvent): Promise<void> {
    return writeJsonlLine(this.file, event);
  }

  read(): Promise<SessionEvent[]> {
    return readJsonlFile<SessionEvent>(this.file);
  }
}
