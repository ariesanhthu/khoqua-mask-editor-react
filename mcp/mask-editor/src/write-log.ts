import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { AnnotationPolygon, AnnotationState } from '@/types';

export interface WriteEntry {
  write_id: string;
  time: string;
  /** Origin of the app (no credentials). */
  base_url: string;
  user: { id: string; displayName: string };
  file_id: string;
  external_key: string;
  revision_before: number;
  revision_after: number;
  state_before: AnnotationState;
  state_after: AnnotationState;
  polygons_before: AnnotationPolygon[];
  polygons_after: AnnotationPolygon[];
  summary: string;
  ops: unknown[];
  /** write_id this write reversed (mask_undo). */
  undo_of?: string;
}

export interface WriteSummary {
  write_id: string;
  time: string;
  file_id: string;
  external_key: string;
  revision_before: number;
  revision_after: number;
  summary: string;
  undo_of?: string;
  undone_by?: string;
}

/**
 * Append-only JSON-lines log in MASK_EDITOR_STATE_DIR/write-log.jsonl. Holds full before/after polygons so a write can
 * be reversed (mask_undo). Never contains passwords, cookies or lock tokens.
 */
export class WriteLog {
  readonly file: string;

  constructor(stateDir: string) {
    this.file = path.join(stateDir, 'write-log.jsonl');
  }

  newId(): string {
    return randomUUID();
  }

  append(entry: WriteEntry) {
    mkdirSync(path.dirname(this.file), { recursive: true });
    appendFileSync(this.file, `${JSON.stringify(entry)}\n`, 'utf8');
  }

  entries(): WriteEntry[] {
    if (!existsSync(this.file)) return [];
    const result: WriteEntry[] = [];
    for (const line of readFileSync(this.file, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try {
        result.push(JSON.parse(line) as WriteEntry);
      } catch {
        // A torn last line (crash mid-append) is skipped; earlier entries stay readable.
      }
    }
    return result;
  }

  find(writeId: string): { entry: WriteEntry; undoneBy?: string } | null {
    const all = this.entries();
    const entry = all.find((item) => item.write_id === writeId);
    if (!entry) return null;
    return { entry, undoneBy: all.find((item) => item.undo_of === writeId)?.write_id };
  }

  list(options: { fileId?: string; limit?: number } = {}): WriteSummary[] {
    const all = this.entries();
    const undoneBy = new Map<string, string>();
    for (const item of all) if (item.undo_of) undoneBy.set(item.undo_of, item.write_id);
    return all
      .filter((item) => !options.fileId || item.file_id === options.fileId)
      .reverse()
      .slice(0, options.limit ?? 20)
      .map((item) => ({
        write_id: item.write_id,
        time: item.time,
        file_id: item.file_id,
        external_key: item.external_key,
        revision_before: item.revision_before,
        revision_after: item.revision_after,
        summary: item.summary,
        ...(item.undo_of ? { undo_of: item.undo_of } : {}),
        ...(undoneBy.has(item.write_id) ? { undone_by: undoneBy.get(item.write_id) } : {}),
      }));
  }
}
