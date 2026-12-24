import type { AdbResults, InstalledApp } from '../../../../shared/adb'
import type { RuleSnapshot } from '../../../../shared/apk'
import { readInstalled } from '../apk/readInstalled'
import { appLabel, fingerprints, pickApps, reuse, type Row, type Scope, type ScanMode } from './model'
import { cache } from './cache'
import type { Work, Output } from './scan.worker'

export const reason = (e: unknown) =>
  String(e).replace(/^.*?invoking remote method .*?: (?:Error: )?|^Error: /, '')
type Inventory = AdbResults['scanApps']
export interface Progress {
  total: number
  rows: Row[]
  reused: number
  matched: number
  current: string
  stage: string
  warning: string
}
export const initial: Progress = {
  total: 0,
  rows: [],
  reused: 0,
  matched: 0,
  current: '',
  stage: '',
  warning: ''
}
export type Target = Pick<InstalledApp, 'serial' | 'sessionId' | 'user'> & { deviceKey: string }
export type Request = { mode: ScanMode; serial: string; scope: Scope; selected: string[]; expected?: string }
type RefreshRequest = { mode: ScanMode; serial: string; expected: string; pkg: string; rules: RuleSnapshot }
function target(serial: string, { sessionId, user, deviceKey }: Inventory): Target {
  return { serial, user, sessionId, deviceKey }
}

function analyzer(rules: RuleSnapshot, signal: AbortSignal) {
  let worker: Worker | undefined
  function dispose() {
    worker?.terminate()
    worker = undefined
  }
  function process(job: Work) {
    signal.throwIfAborted()
    return new Promise<Output>((resolve, reject) => {
      const fresh = !worker
      worker ??= new Worker(new URL('./scan.worker.ts', import.meta.url), { type: 'module' })
      const timer = setTimeout(() => fail('分析超时'), 90000)
      const cancel = () => fail('已停止')
      function off() {
        if (worker) worker.onmessage = worker.onerror = worker.onmessageerror = null
        clearTimeout(timer)
        signal.removeEventListener('abort', cancel)
      }
      function fail(message: string) {
        off()
        dispose()
        reject(Error(message))
      }
      signal.addEventListener('abort', cancel, { once: true })
      worker.onmessage = ({ data }) => {
        off()
        if (data.error) reject(Error(data.error))
        else resolve(data)
      }
      worker.onerror = () => fail('分析线程异常退出')
      worker.onmessageerror = () => fail('读取分析结果失败')
      try {
        worker.postMessage(fresh ? { ...job, rules } : job)
      } catch {
        fail('无法启动分析')
      }
    })
  }
  return { process, dispose }
}

export function scan(...args: Parameters<typeof runScan>) {
  return cache.duringScan(() => runScan(...args))
}

async function runScan(
  request: Request | RefreshRequest,
  signal: AbortSignal,
  started: (t: Target, rules: RuleSnapshot) => void,
  update: (p: Progress) => void
) {
  const { serial, expected } = request
  const refresh = 'pkg' in request
  const adb = window.desktop.adb
  const inventory = await adb.run(serial, 'scanApps')
  signal.throwIfAborted()
  const t = target(serial, inventory)
  if (expected && t.deviceKey !== expected)
    throw Error('设备或 Android 用户已变化，请选择原设备或取消后重新扫描')
  const apps = refresh
    ? pickApps(inventory.rows, 'manual', [request.pkg])
    : pickApps(inventory.rows, request.scope, request.selected)
  if (refresh && !apps.length) throw Error('此应用已不在当前设备的应用列表中')
  // One row must use the same SDK, packing and security rules as its siblings.
  const rules = refresh ? request.rules : await window.desktop.apkRules()
  const quick = request.mode === 'quick'
  const namespace = quick ? t.deviceKey + ':quick' : t.deviceKey
  const hash = await fingerprints(rules, request.mode)
  signal.throwIfAborted()
  started(t, rules)
  const state: Progress = {
    ...initial,
    rows: [],
    total: apps.length,
    warning: refresh ? '' : rules.warnings.join(' · ')
  }
  // A cache hit can take less than a millisecond. Batch view updates so we
  // don't sort all groups or redraw the membership list for each package.
  let painted = -Infinity
  function flush() {
    painted = performance.now()
    update({ ...state, rows: state.rows.slice() })
  }
  function report(stage: string) {
    state.stage = stage
    if (!signal.aborted && performance.now() - painted >= 120) flush()
  }
  signal.addEventListener('abort', flush, { once: true })
  const check = (pkg = '') => adb.run(serial, 'scanCheck', t.user, pkg, String(t.sessionId))
  const parser = analyzer(rules, signal)
  const batchSize = quick ? 8 : 1
  let lastCheck = Date.now()
  try {
    for (let i = 0; i < apps.length; i += batchSize) {
      signal.throwIfAborted()
      if (Date.now() - lastCheck > 4000) {
        await check()
        lastCheck = Date.now()
      }
      state.current = appLabel(apps[i])
      report('检查缓存')
      const batch = await Promise.all(
        apps.slice(i, i + batchSize).map(async (app) => {
          const record = refresh
            ? undefined
            : await cache.get(namespace, app.id).catch(() => {
                state.warning = '本地缓存读取失败，已改用设备数据'
                return undefined
              })
          // A basic package list has no reliable revision. Never reuse an
          // unversioned summary or fetch a whole APK as an implicit fallback.
          return { app, record }
        })
      )
      signal.throwIfAborted()
      const missing = quick
        ? batch
            .filter(({ app, record }) => reuse(record, app.key ?? '', hash) === 'read')
            .map((b) => b.app.id)
        : []
      if (missing.length) report('读取清单与原生库目录')
      const items = missing.length
        ? await adb.run(serial, 'scanFeatures', t.user, JSON.stringify(missing), String(t.sessionId))
        : []
      for (const { app, record } of batch) {
        signal.throwIfAborted()
        state.current = appLabel(app)
        let row: Row = app
        try {
          const revision = app.key || (quick ? '' : await check(app.id))
          const use = reuse(record, revision, hash)
          if (use === 'hit' && record) {
            row = { ...app, data: record.data, cacheUse: 'hit' }
            state.reused++
          } else {
            let input: Work['input']
            if (use === 'match' && record) input = record
            else if (quick) {
              const item = items.find((r) => r.id === app.id)
              if (!item) throw Error('缺少快速扫描结果')
              if ('error' in item) throw Error(item.error)
              input = item
            } else {
              input = await readInstalled(
                { serial, sessionId: t.sessionId, user: t.user, pkg: app.id, origin: 'stats' },
                signal,
                report
              )
            }
            report(use === 'match' ? '重新匹配规则' : quick ? '分析清单与原生库' : '分析安装包')
            const result = await parser.process({ pkg: app.id, input })
            signal.throwIfAborted()
            if (refresh && result.data.partial) throw Error('本次读取不完整')
            row = { ...app, data: result.data, cacheUse: use === 'match' ? 'match' : undefined }
            if (use === 'match') state.matched++
            if (revision)
              await cache.put(namespace, { revision, ...hash, ...result }).catch(() => {
                state.warning = '缓存写入失败，本次结果仍可查看和导出'
              })
          }
        } catch (e) {
          signal.throwIfAborted()
          await check()
          row = { ...app, error: reason(e) }
        }
        signal.throwIfAborted()
        state.rows.push(row)
        report('')
      }
    }
    await check()
  } finally {
    signal.removeEventListener('abort', flush)
    if (!signal.aborted) {
      state.current = ''
      state.stage = ''
      flush()
    }
    parser.dispose()
  }
}
