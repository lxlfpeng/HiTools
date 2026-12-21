import { useEffect, useRef, useState } from 'react'
import {
  AlertCircle,
  Boxes,
  Database,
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
import './apk.scss'

const accept = '.apk,.apks,.apkm,.xapk'
const maxSize = 512 * 1024 * 1024

export default function Apk() {
  const input = useRef<HTMLInputElement>(null)
  const current = useRef<{ worker: Worker; timer: number } | null>(null)
  const [manage, setManage] = useState(false)
  const [drag, setDrag] = useState(false)
  const [stage, setStage] = useState('')
  const [error, setError] = useState('')
  const [file, setFile] = useState<File>()
  const [report, setReport] = useState<Analysis>()
  const pick = () => input.current?.click()
  useCommand('apk', (command) => {
    if (command === 'open') pick()
  })
  function stop() {
    if (current.current) {
      window.clearTimeout(current.current.timer)
      current.current.worker.terminate()
      current.current = null
    }
  }
  useEffect(() => stop, [])
  function clear() {
    stop()
    setStage('')
    setError('')
    setFile(undefined)
    setReport(undefined)
  }
  async function open(files: FileList | File[] | null) {
    if (!files?.length) return
    const f = files[0]
    clear()
    if (files.length !== 1) return setError('请一次选择一个安装包。')
    if (!/\.(apk|apks|apkm|xapk)$/i.test(f.name))
      return setError('不支持该文件格式，请选择 APK、APKS、APKM 或 XAPK。')
    if (!f.size || f.size > maxSize) return setError('请选择非空且不超过 512 MiB 的安装包。')
    setFile(f)
    setStage('正在加载本地规则…')
    let worker: Worker | undefined
    try {
      worker = new Worker(new URL('./apk.worker.ts', import.meta.url), { type: 'module' })
      function finish(message: string, result?: Analysis) {
        if (current.current?.worker !== worker) return
        stop()
        setStage('')
        setError(message)
        setReport(result)
      }
      current.current = { worker, timer: window.setTimeout(() => finish('分析超时，已停止。'), 90000) }
      worker.onmessage = ({ data }) => {
        if (current.current?.worker !== worker) return
        if (data.stage) setStage(data.stage)
        else finish(data.error || '', data.result)
      }
      worker.onerror = () => finish('分析任务异常终止，请重新选择文件。')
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
  const rulesButton = (
    <button className="apk-button" onClick={() => setManage(true)}>
      <Database />
      规则管理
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
            <button className="apk-button" onClick={pick}>
              <FolderOpen />
              打开安装包
            </button>
            <button className="icon" title="清空结果" onClick={clear}>
              <X />
            </button>
          </div>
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
          {!stage && <div className="apk-manage">{rulesButton}</div>}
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
                <div className="apk-file">{file?.name}</div>
                <p role="status">{stage}</p>
                <button className="apk-button" onClick={clear}>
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
            if (changed && file && report) void open([file])
          }}
        />
      )}
      {drag && <div className="apk-overlay">松开以分析安装包</div>}
    </section>
  )
}
