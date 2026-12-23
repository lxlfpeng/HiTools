import { useContext, useEffect, useState } from 'react'
import { FolderLock, FolderOpen, RefreshCw, ChevronRight } from 'lucide-react'
import type { AppTools, InstallOptions } from '../../../../shared/adb'
import { FlatDialog } from '../../components/FlatDialog'
import { Target, bridge, matches, reason } from './common'

export type AppPanel = '应用权限管理' | 'Activity 管理' | 'Deep Link 调试' | '打开应用目录'

export function InstallDialog({
  initial,
  save,
  close
}: {
  initial: InstallOptions
  save: (opts: InstallOptions) => void
  close: () => void
}) {
  const [value, set] = useState(initial)
  function option(key: keyof InstallOptions, name: string, note: string) {
    return (
      <label className="tool-option">
        <input
          type="checkbox"
          aria-label={name}
          checked={value[key]}
          onChange={(e) => set({ ...value, [key]: e.target.checked })}
        />
        <span>
          {name}
          <small>{note}</small>
        </span>
      </label>
    )
  }
  return (
    <FlatDialog title="安装选项" onOk={() => save(value)} onCancel={close} width={422}>
      <div className="app-tools">
        {option('replace', '覆盖安装', '允许更新已安装的同签名应用，保留应用数据。')}
        {option('test', '允许测试包', '允许安装标记为 testOnly 的应用。')}
        {option('downgrade', '允许降级', '仅在系统允许时安装较低版本，可能影响应用数据。')}
        {option(
          'split',
          '合并安装拆分 APK',
          '将多个 APK 作为同一应用安装，需包含主包。APKS 文件会自动合并，无需勾选。'
        )}
        <small>选项适用于当前设备的文件选择和拖放安装。</small>
      </div>
    </FlatDialog>
  )
}

export function AppToolDialog({
  title,
  pkg,
  user,
  close
}: {
  title: AppPanel
  pkg: string
  user: string
  close: () => void
}) {
  const { serial, navigate } = useContext(Target)
  const [tools, setTools] = useState<AppTools>()
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, notice] = useState('')
  const [error, fail] = useState('')
  const permissions = title === '应用权限管理'
  const list = permissions || title === 'Activity 管理'
  const link = title === 'Deep Link 调试'
  async function perform(action: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    notice('')
    fail('')
    try {
      await action()
    } catch (e) {
      fail(reason(e))
    } finally {
      setBusy(false)
    }
  }
  function load() {
    return perform(async () => {
      setTools(await bridge.run(serial, 'appTools', pkg, user))
    })
  }
  useEffect(() => {
    if (list) void load()
  }, [])
  function change(permission: AppTools['permissions'][number]) {
    void perform(async () => {
      const result = await bridge.run(
        serial,
        permission.granted ? 'revokePermission' : 'grantPermission',
        JSON.stringify([pkg, permission.name]),
        user
      )
      setTools(result)
      notice((permission.granted ? '已撤销' : '已授权') + ' · ' + permission.label)
    })
  }
  function start(action: 'deepLink' | 'startActivity', value: string) {
    void perform(async () => {
      notice(await bridge.run(serial, action, JSON.stringify([pkg, value]), user))
    })
  }
  function folder(label: string, path: string, privateDir = false) {
    return (
      <button
        className="tool-folder"
        disabled={busy}
        onClick={() =>
          void perform(async () => {
            if ((await bridge.run(serial, 'appUser')) !== user)
              throw Error('Android 用户已切换，请重新选择应用')
            close()
            navigate?.({ page: '文件', user, pkg, path })
          })
        }
      >
        {privateDir ? <FolderLock size={18} /> : <FolderOpen size={18} />}
        <span>
          {label}
          <small>{path}</small>
        </span>
        <ChevronRight size={15} />
      </button>
    )
  }
  const rows = permissions
    ? tools?.permissions
        .filter((row) => matches(row.label + ' ' + row.name, query))
        .map((row) => (
          <div key={row.name} className="tool-row">
            <span>
              {row.label !== row.name && row.label}
              <small>{row.name}</small>
            </span>
            <small className={row.granted ? 'granted' : ''}>{row.granted ? '已授权' : '未授权'}</small>
            {row.fixed ? (
              <small>受限制</small>
            ) : (
              <button disabled={busy} onClick={() => change(row)}>
                {row.granted ? '撤销' : '授权'}
              </button>
            )}
          </div>
        ))
    : tools?.activities
        .filter((row) => matches(row.name, query))
        .map((row) => (
          <div key={row.name} className="tool-row">
            <span>
              {row.name}
              {row.permission && <small>需要 {row.permission}</small>}
            </span>
            {!row.enabled ? (
              <small>已禁用</small>
            ) : !row.allowed ? (
              <small>权限受限</small>
            ) : (
              <button disabled={busy} onClick={() => start('startActivity', row.name)}>
                启动
              </button>
            )}
          </div>
        ))
  return (
    <FlatDialog
      title={title}
      width={list ? 610 : 500}
      onCancel={close}
      onOk={link ? () => start('deepLink', query.trim()) : undefined}
      okLabel="打开链接"
      okDisabled={busy || !query.trim()}
    >
      <div className="app-tools">
        <strong>
          {pkg}
          <small>用户 {user}</small>
        </strong>
        {list ? (
          <>
            <div className="tool-search">
              <input
                className="rename-field"
                placeholder={permissions ? '搜索权限名称' : '搜索 Activity'}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <button disabled={busy} title="刷新" onClick={load}>
                <RefreshCw size={15} />
              </button>
            </div>
            <div className="tool-rows">
              {rows?.length ? (
                rows
              ) : (
                <small>
                  {busy
                    ? '正在读取…'
                    : error
                      ? '读取失败'
                      : query
                        ? '没有匹配项'
                        : permissions
                          ? '没有运行时权限'
                          : '没有对外开放的 Activity'}
                </small>
              )}
            </div>
            <small>
              {permissions
                ? '仅显示运行时权限。撤销权限可能导致应用重启。'
                : '仅显示对外开放的 Activity，启动结果由手机系统决定。'}
            </small>
          </>
        ) : link ? (
          <>
            <label htmlFor="app-uri">链接 URI</label>
            <input
              className="rename-field"
              id="app-uri"
              placeholder="myapp://product/123 或 https://example.com"
              value={query}
              maxLength={4096}
              onChange={(e) => {
                setQuery(e.target.value)
                notice('')
                fail('')
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing && query.trim())
                  start('deepLink', query.trim())
              }}
            />
            <small>仅使用当前应用打开，链接不会保存到历史记录。</small>
          </>
        ) : (
          <>
            {folder('应用数据', (user === '0' ? '/data/data/' : '/data/user/' + user + '/') + pkg, true)}
            {folder(
              '外部存储',
              (user === '0' ? '/sdcard' : '/storage/emulated/' + user) + '/Android/data/' + pkg
            )}
            <small>访问应用数据需要应用允许调试或设备已有相应权限。</small>
          </>
        )}
        {busy && <small role="status">正在执行…</small>}
        {error && (
          <div className="error" role="alert">
            {error}
          </div>
        )}
        {message && <div role="status">{message}</div>}
      </div>
    </FlatDialog>
  )
}
