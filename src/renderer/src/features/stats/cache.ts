import type { RecordData } from './model'
import { evictions, payloadSize, type CacheEntry } from './retention'
import { useApp } from '../../store'

const name = 'hitools-app-statistics'
const store = 'packages'
let scans = 0
async function exists() {
  return !!opening || (await indexedDB.databases()).some((db) => db.name === name)
}
let opening: Promise<IDBDatabase> | undefined
function database() {
  if (!opening)
    opening = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(name, 1)
      request.onupgradeneeded = () => request.result.createObjectStore(store)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    }).catch((error) => {
      opening = undefined
      throw error
    })
  return opening
}
async function access<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await database()
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(store, mode)
    const request = run(tx.objectStore(store))
    tx.oncomplete = () => resolve(request.result)
    tx.onabort = () => reject(tx.error)
  })
}
// Keep the v1 format readable by previous releases. Walk one record at a time
// and retain only its key and size. Select and delete within one transaction.
async function trim() {
  const limit = useApp.getState().prefs.statsCacheLimit
  if (!limit || scans || !(await exists())) return
  const db = await database()
  if (scans || useApp.getState().prefs.statsCacheLimit !== limit) return
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite')
    const table = tx.objectStore(store)
    const request = table.openCursor()
    const entries: CacheEntry[] = []
    const now = Date.now()
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error)
    request.onsuccess = () => {
      if (useApp.getState().prefs.statsCacheLimit !== limit) return
      const cursor = request.result
      if (!cursor) {
        for (const key of evictions(entries, now, limit * 1048576)) table.delete(key)
        return
      }
      const record = cursor.value
      if (
        record?.info?.packageName &&
        Array.isArray(cursor.key) &&
        cursor.key[1] === record.info.packageName
      ) {
        // Old records get a full retention period starting at opt-in.
        if (!Number.isFinite(record.written)) {
          record.written = now
          cursor.update(record)
        }
        entries.push({ key: cursor.key, written: record.written, bytes: payloadSize(record) })
      }
      cursor.continue()
    }
  })
}
export const cache = {
  trim,
  async count() {
    return (await exists()) ? access('readonly', (s) => s.count()) : 0
  },
  async duringScan(run: () => Promise<void>) {
    scans++
    try {
      await run()
    } finally {
      scans--
      void trim().catch(() => {})
    }
  },
  async get(device: string, pkg: string): Promise<RecordData | undefined> {
    const record = await access<RecordData | undefined>('readonly', (s) => s.get([device, pkg]))
    return record?.info?.packageName === pkg ? record : undefined
  },
  put: (device: string, record: RecordData) =>
    access('readwrite', (s) => s.put({ ...record, written: Date.now() }, [device, record.info.packageName])),
  async clear() {
    if (scans) throw Error('请在应用统计扫描结束后重试')
    await access('readwrite', (s) => s.clear())
  }
}
