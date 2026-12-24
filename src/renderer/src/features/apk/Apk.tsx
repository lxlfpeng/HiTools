import { readInstalled } from './readInstalled'
import { useApp } from '../../store'
import type { InstalledApp } from '../../../../shared/adb'
import { useEffect, useRef, useState } from 'react'
import {
  AlertCircle,
  ArrowLeft,
  Boxes,
  Database,
  Download,
  FileText,
  FileJson,
  Globe,
  FileSearch,
  FolderOpen,
  HardDrive,
  LoaderCircle,
  Package,
  Scan,
  ShieldCheck,
  X
} from 'lucide-react'
import { useCommand } from '../shared'
import type { Analysis } from './analyze'
import { Report, sizeText } from './Report'
import { Rules } from './Rules'
import { FlatDialog } from '../../components/FlatDialog'
import { renderReport, type Format } from './export'
import './apk.scss'

function ExportReport({ report, file }: { report: Analysis; file: Pick<File, 'name' | 'size'> }) {
  const [visible, show] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState(false)
  async function save(format: Format) {
    if (busy) return
    setBusy(true)
    fail(false)
    try {
      const name = (report.packageName || 'apk').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 100)
      const ok = await window.desktop.saveText(renderReport(format, report, file), name + '-report.' + format)
      if (ok) show(false)
    } catch {
      fail(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <button
        className="apk-button"
        onClick={() => {
          fail(false)
          show(true)
        }}
      >
        <Download />
        导出报告
      </button>
      {visible && (
        <FlatDialog
          title="导出报告"
          width={420}
          onCancel={() => {
            if (!busy) show(false)
          }}
        >
          <div className="apk-formats">
            <p>导出当前分析的全部结果，包含文件名、签名信息、规则版本和匹配证据。</p>
            {(
              [
                ['html', Globe, 'HTML', '浏览器查看或打印'],
                ['md', FileText, 'Markdown', '写入项目文档'],
                ['json', FileJson, 'JSON', '脚本处理与比对']
              ] as const
            ).map(([f, Icon, label, hint]) => (
              <button key={f} className="apk-button" disabled={busy} onClick={() => save(f)}>
                <Icon />
                {label}
                <small>{hint}</small>
              </button>
            ))}
            {error && <p role="alert">报告保存失败，请检查目标目录和可用空间。</p>}
          </div>
        </FlatDialog>
      )}
    </>
  )
}

const accept = '.apk,.apks,.apkm,.xapk'
const maxSize = 512 * 1024 * 1024

export default function Apk() {
  const input = useRef<HTMLInputElement>(null)
  const current = useRef<{ worker: Worker; timer: number } | null>(null)
  const pending = useApp((s) => s.pendingApk)
  const [deviceApp, setDeviceApp] = useState<InstalledApp>()
  const transfer = useRef<AbortController | undefined>(undefined)
  const [manage, setManage] = useState(false)
  const [updates, notify] = useState(0)
  useEffect(() => {
    const receive = (s: import('../../../../shared/apk').CheckStatus) => notify(Object.keys(s.updates).length)
    void window.desktop
      .manageApkRules({ op: 'status' })
      .then((r) => {
        if (r.status) receive(r.status)
      })
      .catch(() => {})
    return window.desktop.onApkChecks(receive)
  }, [])
  const [drag, setDrag] = useState(false)
  const [stage, setStage] = useState('')
  const [error, setError] = useState('')
  const [file, setFile] = useState<Pick<File, 'name' | 'size'>>()
  // Only local disk selections can be reused. Device transfers are memory-backed blobs.
  const local = useRef<File | undefined>(undefined)
  const [report, setReport] = useState<Analysis>()
  const pick = () => input.current?.click()
  useCommand('apk', (command) => {
    if (command === 'open') pick()
  })
  function stop() {
    if (transfer.current) {
      transfer.current.abort()
      transfer.current = undefined
    }
    if (current.current) {
      window.clearTimeout(current.current.timer)
      const { worker } = current.current
      worker.onmessage = worker.onerror = worker.onmessageerror = null
      worker.terminate()
      current.current = null
    }
  }
  useEffect(() => stop, [])
  // Release the small label after the old report subtree has detached.
  useEffect(() => {
    if (!stage && !report) setFile(undefined)
  }, [stage, report])
  function clear(keepOrigin = false) {
    stop()
    setStage('')
    setError('')
    local.current = undefined
    setReport(undefined)
    if (!keepOrigin) setDeviceApp(undefined)
  }
  useEffect(() => {
    if (!pending) return
    useApp.setState({ pendingApk: undefined })
    void loadDevice(pending)
  }, [pending])
  async function loadDevice(source: InstalledApp, refresh = false) {
    clear()
    setFile(undefined)
    setManage(false)
    setDeviceApp(source)
    const request = new AbortController()
    transfer.current = request
    setStage('正在核对设备和安装包…')
    try {
      const file = await readInstalled(source, request.signal, setStage)
      if (transfer.current !== request) return
      transfer.current = undefined
      await open([file], source)
    } catch (e) {
      if (transfer.current !== request) return
      stop()
      setStage('')
      if (refresh && file && report) {
        setFile(file)
        setReport(report)
        setError('设备安装包读取失败，已保留原报告。请连接原设备后重新分析。')
        return
      }
      setError(String(e).replace(/^.*?invoking remote method .*?: (?:Error: )?|^Error: /, ''))
    }
  }
  async function open(files: FileList | File[] | null, source?: InstalledApp) {
    if (!files?.length) return
    const f = files[0]
    clear()
    if (files.length !== 1) return setError('请一次选择一个安装包。')
    if (!/\.(apk|apks|apkm|xapk)$/i.test(f.name))
      return setError('不支持该文件格式，请选择 APK、APKS、APKM 或 XAPK。')
    if (!f.size || f.size > maxSize) return setError('请选择非空且不超过 512 MiB 的安装包。')
    setDeviceApp(source)
    setFile({ name: f.name, size: f.size })
    setStage('正在加载本地规则…')
    let worker: Worker | undefined
    try {
      worker = new Worker(new URL('./apk.worker.ts', import.meta.url), { type: 'module' })
      function finish(message: string, result?: Analysis) {
        if (current.current?.worker !== worker) return
        stop()
        setStage('')
        setError(message)
        if (result && !source) local.current = f
        setReport(result)
      }
      current.current = { worker, timer: window.setTimeout(() => finish('分析超时，已停止。'), 90000) }
      worker.onmessage = ({ data }) => {
        if (current.current?.worker !== worker) return
        if (data.stage) setStage(data.stage)
        else if (source && data.result && data.result.packageName !== source.pkg)
          finish('安装包与所选应用不符，请刷新应用列表后重试。')
        else finish(data.error || '', data.result)
      }
      worker.onmessageerror = worker.onerror = () => finish('分析任务异常终止，请重新选择文件。')
      const rules = await window.desktop.apkRules()
      if (current.current?.worker !== worker) return
      setStage('正在读取安装包…')
      worker.postMessage({ file: f, rules })
    } catch {
      if (worker && current.current?.worker !== worker) return
      stop()
      setStage('')
      setError('无法启动分析，请检查内置规则包是否完整。')
    }
  }
  const stats = deviceApp?.origin === 'stats'
  const backLabel = stats ? '返回应用统计' : '返回应用列表'
  const back = deviceApp && (
    <button
      className="icon"
      title={backLabel}
      aria-label={backLabel}
      onClick={() => useApp.getState().go(stats ? 'stats' : 'adb')}
    >
      <ArrowLeft size={18} />
    </button>
  )
  const rulesButton = (
    <button className="apk-button" onClick={() => setManage(true)}>
      <Database />
      规则管理{updates > 0 && <span className="rule-dot" title={updates + ' 个规则库可更新'} />}
    </button>
  )
  return (
    <section
      className={'apk-page' + (drag ? ' is-drag' : '')}
      aria-label="APK 分析"
      onDragOver={(e) => {
        e.preventDefault()
        if (e.dataTransfer.types.includes('Files')) {
          setDrag(true)
          e.dataTransfer.dropEffect = 'copy'
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrag(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        setDrag(false)
        void open(e.dataTransfer.files)
      }}
    >
      <input
        hidden
        type="file"
        accept={accept}
        ref={input}
        aria-label="APK 文件"
        onChange={(e) => {
          void open(e.target.files)
          e.target.value = ''
        }}
      />
      {report && file ? (
        <>
          <div className="apk-head">
            {back}
            {report.icon?.dataUri?.startsWith('data:image/') ? (
              <img src={report.icon.dataUri} alt="应用图标" />
            ) : (
              <span className="apk-symbol">
                <Package size={26} />
              </span>
            )}
            <div className="apk-title">
              <h1 title={report.appName}>{report.appName}</h1>
              <span title={report.packageName}>{report.packageName}</span>
            </div>
            {rulesButton}
            <ExportReport report={report} file={file} />
            <button className="apk-button" onClick={pick}>
              <FolderOpen />
              打开安装包
            </button>
            <button className="icon" title="清空结果" onClick={() => clear()}>
              <X />
            </button>
          </div>
          {error && (
            <p className="apk-warning" role="alert">
              {error}
            </p>
          )}
          <Report report={report} file={file} />
          <div className="apk-footer">
            <span title={file.name}>
              <HardDrive />
              {file.name}
            </span>
            <span>{sizeText(file.size)}</span>
            <span>
              <Database />
              LibChecker v{report.rules.dataVersion} · {report.rules.count.toLocaleString()} 条
              {report.rules.customCount > 0 ? ' + 自定义 ' + report.rules.customCount + ' 条' : ''}
            </span>
          </div>
        </>
      ) : (
        <div className="apk-start">
          {!stage && (
            <div className="apk-manage">
              {back}
              {rulesButton}
            </div>
          )}
          <div className="apk-drop">
            <div className="apk-emblem">
              {stage ? (
                <LoaderCircle className="apk-spin" size={40} />
              ) : (
                <>
                  <Scan size={66} />
                  <Package size={32} />
                </>
              )}
            </div>
            <h1>{stage ? '正在分析安装包' : '拖入 Android 安装包'}</h1>
            {stage ? (
              <>
                <div className="apk-file">{file?.name ?? deviceApp?.pkg}</div>
                <p role="status">{stage}</p>
                <button className="apk-button" onClick={() => clear(true)}>
                  取消分析
                </button>
              </>
            ) : (
              <>
                <p>支持 APK、APKS、APKM、XAPK，单个文件最大 512 MiB</p>
                <button className="apk-button primary" onClick={pick}>
                  <FolderOpen />
                  选择安装包
                </button>
                {error && (
                  <p className="apk-error" role="alert">
                    <AlertCircle size={16} />
                    {error}
                  </p>
                )}
              </>
            )}
          </div>
          <div className="apk-hints">
            <span>
              <FileSearch />
              应用信息与组件
            </span>
            <span>
              <Boxes />
              SDK 与原生库
            </span>
            <span>
              <ShieldCheck />
              权限、签名与安全特征
            </span>
          </div>
          <p>在本机离线分析，文件不会上传</p>
        </div>
      )}
      {manage && (
        <Rules
          close={(changed) => {
            setManage(false)
            if (!changed || !report) return
            if (deviceApp) void loadDevice(deviceApp, true)
            else if (local.current) void open([local.current])
          }}
        />
      )}
      {drag && <div className="apk-overlay">松开以分析安装包</div>}
    </section>
  )
}
