import type { RecordData } from './model'

const store = 'packages'
let opening: Promise<IDBDatabase> | undefined
function database() {
  if (!opening)
    opening = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('hitools-app-statistics', 1)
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
export const cache = {
  async get(device: string, pkg: string): Promise<RecordData | undefined> {
    const record = await access<RecordData | undefined>('readonly', (s) => s.get([device, pkg]))
    return record?.info?.packageName === pkg ? record : undefined
  },
  put: (device: string, record: RecordData) =>
    access('readwrite', (s) => s.put(record, [device, record.info.packageName])),
  clear: () => access('readwrite', (s) => s.clear())
}
