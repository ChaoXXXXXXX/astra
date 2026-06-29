import DatabaseDriver from 'better-sqlite3';
import { ensureDir } from '../utils/fs.js';
import path from 'node:path';

export class VibeDatabase {
  private db?: DatabaseDriver.Database;

  constructor(readonly workspaceRoot: string) {}

  async open(): Promise<DatabaseDriver.Database> {
    await ensureDir(path.join(this.workspaceRoot, '.vibe/cache'));
    this.db ??= new DatabaseDriver(path.join(this.workspaceRoot, '.vibe/cache/vibe.sqlite'));
    this.migrate(this.db);
    return this.db;
  }

  close(): void {
    this.db?.close();
    this.db = undefined;
  }

  private migrate(db: DatabaseDriver.Database): void {
    db.exec(`
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        cwd TEXT NOT NULL,
        task TEXT,
        mode TEXT NOT NULL,
        model_provider TEXT,
        model_name TEXT,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL,
        type TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS file_summaries (
        repo_hash TEXT NOT NULL,
        file_path TEXT NOT NULL,
        file_hash TEXT NOT NULL,
        summary TEXT NOT NULL,
        symbols_json TEXT,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (repo_hash, file_path)
      );

      CREATE TABLE IF NOT EXISTS approvals (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        repo_hash TEXT NOT NULL,
        rule_type TEXT NOT NULL,
        pattern TEXT NOT NULL,
        decision TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `);
  }
}
