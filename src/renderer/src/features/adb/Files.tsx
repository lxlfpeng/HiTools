import { useEffect, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Folder,
  File,
  FolderPlus,
  Download,
  Upload,
  Trash2,
  House,
  LayoutGrid,
  List
} from 'lucide-react'
import type { Entry } from '../../../../shared/adb'
import { FlatDialog } from '../../components/FlatDialog'
import { bytes, FieldDialog, Filter, matches, Refresh, Status, useRead } from './common'
const home = '/sdcard'
export function Files() {
  const [history, setHistory] = useState([home])
  const [index, setIndex] = useState(0)
  const path = history[index]
  const [address, setAddress] = useState(path)
  const editing = address !== path
  const [query, setQuery] = useState('')
  const [grid, setGrid] = useState(false)
  const [name, setName] = useState('')
  const [dialog, show] = useState('')
  const [preview, setPreview] = useState('')
  const s = useRead('files', path)
  const list = s.data?.rows.filter((item) => matches(item.name, query)) || []
  const current = editing ? undefined : list.find((item) => item.name === name)
  const full = (file: string) => path.replace(/\/+$/, '') + '/' + file
  useEffect(() => {
    if (!s.active) setPreview('')
  }, [s.active])
  function select(next: string) {
    setName(next)
    if (next !== name) setPreview('')
  }
  function go(next: string, at?: number) {
    if (s.busy) return
    const target = next.replace(/\/+/g, '/').replace(/\/$/, '') || '/'
    if (at !== undefined) setIndex(at)
    else if (target !== path) {
      setHistory([...history.slice(0, index + 1), target])
      setIndex(index + 1)
    } else s.refresh()
    setAddress(target)
    setQuery('')
    select('')
  }
  function open(file?: Entry) {
    if (!file || editing || s.busy) return
    if (file.dir) return go(full(file.name))
    select(file.name)
    setPreview(file.name)
  }
  return (
    <>
      <div className="adb-bar">
        <button title="后退" disabled={!index} onClick={() => go(history[index - 1], index - 1)}>
          <ArrowLeft size={15} />
        </button>
        <button
          title="前进"
          disabled={index >= history.length - 1}
          onClick={() => go(history[index + 1], index + 1)}
        >
          <ArrowRight size={15} />
        </button>
        <button
          title="上一级"
          disabled={path === '/'}
          onClick={() => go(path.slice(0, path.lastIndexOf('/')))}
        >
          <ArrowUp size={15} />
        </button>
        <button title="内部存储" onClick={() => go(home)}>
          <House size={15} />
        </button>
        <input
          className="spacer"
          aria-label="设备路径"
          title="按 Enter 打开路径，按 Esc 取消编辑"
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'Enter') go(address)
            if (e.key === 'Escape') setAddress(path)
          }}
        />
        <Refresh state={s} />
        <Filter value={query} set={setQuery} />
        <button title="列表视图" aria-pressed={!grid} onClick={() => setGrid(false)}>
          <List size={16} />
        </button>
        <button title="图标视图" aria-pressed={grid} onClick={() => setGrid(true)}>
          <LayoutGrid size={16} />
        </button>
      </div>
      <div className="adb-bar">
        <button disabled={editing || s.busy || !s.data} onClick={() => show('mkdir')}>
          <FolderPlus size={15} />
          新建文件夹
        </button>
        <button disabled={editing || s.busy || !s.data} onClick={() => s.run('push', path, '', true)}>
          <Upload size={15} />
          上传
        </button>
        <button disabled={s.busy || !current} onClick={() => open(current)}>
          {current?.dir ? '打开' : '预览'}
        </button>
        <button disabled={s.busy || !current || current.dir} onClick={() => s.run('pull', full(name))}>
          <Download size={15} />
          下载
        </button>
        <button disabled={s.busy || !current} onClick={() => show('rename')}>
          重命名
        </button>
        <button disabled={!current} onClick={() => window.desktop.copyText(full(name))}>
          复制路径
        </button>
        <button disabled={s.busy || !current} onClick={() => s.run('delete', full(name), '', true)}>
          <Trash2 size={14} />
          删除
        </button>
      </div>
      <div className="adb-scroll">
        {grid ? (
          <div className="adb-grid">
            {list.map((file) => (
              <button
                key={file.name}
                title={file.name}
                aria-selected={file === current}
                onClick={() => select(file.name)}
                onDoubleClick={() => open(file)}
              >
                {file.dir ? <Folder size={36} color="var(--accent-link)" /> : <File size={36} />}
                <span>{file.name}</span>
              </button>
            ))}
          </div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>名称</th>
                <th>大小</th>
                <th>修改时间</th>
              </tr>
            </thead>
            <tbody>
              {list.map((file) => (
                <tr
                  key={file.name}
                  aria-selected={file === current}
                  onClick={() => select(file.name)}
                  onDoubleClick={() => open(file)}
                >
                  <td>
                    <div className="adb-cell">
                      {file.dir ? <Folder size={17} color="var(--accent-link)" /> : <File size={16} />}
                      {file.name}
                    </div>
                  </td>
                  <td>{file.dir ? '—' : bytes(file.bytes)}</td>
                  <td>{new Date(file.modified).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {!list.length && !s.reading && <p className="adb-placeholder">{s.error || '没有文件'}</p>}
      </div>
      <Status state={editing ? { ...s, message: '按 Enter 打开路径，按 Esc 取消编辑' } : s}>
        {s.data?.partial ? '部分条目无权读取　' : ''}
        {list.length} 项　{current ? full(name) : path}
      </Status>
      {dialog && (
        <FieldDialog
          title={dialog === 'mkdir' ? '新建文件夹' : '重命名'}
          initial={dialog === 'mkdir' ? '' : name}
          close={() => show('')}
          submit={(v) =>
            dialog === 'mkdir' ? s.run('mkdir', path, v, true) : s.run('rename', full(name), v, true)
          }
        />
      )}
      {s.active && preview && current?.name === preview && (
        <Preview key={full(preview)} path={full(preview)} name={preview} close={() => setPreview('')} />
      )}
    </>
  )
}

// Keep the response in the selected file's lifetime, including while it is loading.
function Preview({ path, name, close }: { path: string; name: string; close: () => void }) {
  const state = useRead('preview', path)
  const preview = state.data
  if (!preview && !state.error) return <Status state={state}>正在预览 {name}</Status>
  return (
    <FlatDialog title={name} width={680} onCancel={close}>
      {preview?.image ? (
        <img className="adb-preview" src={preview.image} />
      ) : (
        <pre className="flat-description">{state.error || preview?.text}</pre>
      )}
    </FlatDialog>
  )
}
