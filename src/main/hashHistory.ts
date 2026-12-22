import { closeSync, openSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import {
  algorithms,
  historyPageSize,
  previewLimit,
  type Digests,
  type HashFilter,
  type HashRecord,
  type HashSource,
  type HistoryAction,
  type HistoryPage
} from '../shared/hash.ts'

export function textSource(text: string): HashSource {
  // Stop at a code point boundary. Never persist the rest of a large input.
  let preview = '',
    count = 0
  for (const char of text) {
    if (count++ === previewLimit) break
    preview += char
  }
  return { kind: 'text', preview, truncated: preview.length < text.length }
}

function condition(filter: HashFilter) {
  if (filter === 'all') return ''
  if (filter === 'text') return " WHERE kind = 'text'"
  if (filter === 'file') return " WHERE kind = 'file'"
  throw Error('Invalid history filter')
}

async function fileStatus(path: string, bytes: number, modified: number): Promise<HashRecord['status']> {
  try {
    const info = await stat(path)
    return info.isFile() && info.size === bytes && info.mtimeMs === modified ? 'available' : 'changed'
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    return code === 'ENOENT' || code === 'ENOTDIR' ? 'missing' : 'unavailable'
  }
}

export class HashHistory {
  private database?: DatabaseSync
  private auto?: { batch: string; id: number | bigint }
  private readonly path: string
  constructor(profile: string) {
    this.path = join(profile, 'hash-history.sqlite')
  }

  private get db() {
    if (this.database) return this.database
    closeSync(openSync(this.path, 'a', 0o600))
    const db = new DatabaseSync(this.path)
    try {
      db.exec(`
        PRAGMA secure_delete = ON;
        CREATE TABLE IF NOT EXISTS hashes (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          created INTEGER NOT NULL,
          kind TEXT NOT NULL,
          source BLOB NOT NULL,
          truncated INTEGER NOT NULL,
          modified REAL,
          bytes INTEGER NOT NULL,
          md5 TEXT NOT NULL, sha1 TEXT NOT NULL, sha256 TEXT NOT NULL, sha512 TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS hashes_kind ON hashes(kind, id);
      `)
      this.database = db
      return db
    } catch (error) {
      db.close()
      throw error
    }
  }
  close() {
    this.database?.close()
    this.database = undefined
    this.auto = undefined
  }

  add(result: Digests, source: HashSource, batch?: string) {
    // Only this process knows the last automatic row ID. A client cannot choose a row to replace.
    const editing = source.kind === 'text' ? batch : undefined
    const id = editing && this.auto?.batch === editing ? this.auto.id : null
    const { lastInsertRowid } = this.db
      .prepare(
        `INSERT OR REPLACE INTO hashes
      (id,created,kind,source,truncated,modified,bytes,md5,sha1,sha256,sha512)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`
      )
      .run(
        id,
        Date.now(),
        source.kind,
        // SQLite text reads in Node stop at embedded NULs. Keep the UTF-8 bytes intact.
        Buffer.from(source.kind === 'text' ? source.preview : source.path),
        Number(source.kind === 'text' && source.truncated),
        source.kind === 'file' ? source.modified : null,
        result.bytes,
        ...algorithms.map((name) => result.values[name])
      )
    this.auto = editing ? { batch: editing, id: lastInsertRowid } : undefined
  }

  remove(command: HistoryAction) {
    if (command.action === 'delete' && Number.isSafeInteger(command.id) && command.id > 0) {
      this.db.prepare('DELETE FROM hashes WHERE id = ?').run(command.id)
    } else if (command.action === 'clear') {
      this.db.prepare('DELETE FROM hashes' + condition(command.filter)).run()
    } else throw Error('Invalid history action')
    this.auto = undefined
  }

  async list(filter: HashFilter, requested: number): Promise<HistoryPage> {
    if (!Number.isSafeInteger(requested) || requested < 0) throw Error('Invalid history page')
    const where = condition(filter)
    const total = Number(this.db.prepare('SELECT COUNT(*) AS total FROM hashes' + where).get()!.total)
    const page = Math.min(requested, Math.max(0, Math.ceil(total / historyPageSize) - 1))
    const items = this.db
      .prepare('SELECT * FROM hashes' + where + ' ORDER BY id DESC LIMIT ? OFFSET ?')
      .all(historyPageSize, page * historyPageSize)
    const rows = await Promise.all(
      items.map(async (item): Promise<HashRecord> => {
        if (!(item.source instanceof Uint8Array)) throw Error('Invalid history source')
        const source = Buffer.from(item.source).toString('utf8')
        const base = {
          id: Number(item.id),
          created: Number(item.created),
          bytes: Number(item.bytes),
          values: {
            MD5: String(item.md5),
            'SHA-1': String(item.sha1),
            'SHA-256': String(item.sha256),
            'SHA-512': String(item.sha512)
          }
        }
        if (item.kind === 'text')
          return { ...base, name: '', kind: 'text', preview: source, truncated: !!item.truncated }
        const modified = Number(item.modified)
        return {
          ...base,
          name: basename(source),
          kind: 'file',
          path: source,
          modified,
          status: await fileStatus(source, base.bytes, modified)
        }
      })
    )
    return { rows, total, page }
  }
}
