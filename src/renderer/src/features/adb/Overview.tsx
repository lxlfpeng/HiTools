import { useState } from 'react'
import {
  Copy,
  ArrowLeft,
  Circle,
  Square,
  Volume1,
  Volume2,
  Power,
  Smartphone,
  Microchip,
  Monitor
} from 'lucide-react'
import { FlatDialog } from '../../components/FlatDialog'
import { FieldDialog, Refresh, Status, useRead } from './common'

const groups = [
  {
    title: '设备信息',
    icon: Smartphone,
    keys: ['序列号', '品牌', '型号', '设备名', 'Android 版本', 'API 级别', '内核', 'IP 地址']
  },
  {
    title: '硬件与存储',
    icon: Microchip,
    keys: ['处理器', 'CPU 架构', '核心数', '内存', '存储', '电量', '运行时间']
  },
  { title: '显示', icon: Monitor, keys: ['物理分辨率', '当前分辨率', '屏幕密度', '字体缩放'] }
]
const keys = [
  { id: '4', icon: ArrowLeft, name: '返回' },
  { id: '3', icon: Circle, name: '主页' },
  { id: '187', icon: Square, name: '最近任务' },
  { id: '25', icon: Volume1, name: '音量减' },
  { id: '24', icon: Volume2, name: '音量加' },
  { id: '26', icon: Power, name: '电源' }
]
export function Overview() {
  const s = useRead('overview')
  const [modal, show] = useState('')
  const values: Record<string, string> = { ...s.data, 序列号: s.serial }
  return (
    <>
      <div className="adb-bar">
        <Refresh state={s} />
        <button onClick={() => show('font')}>字体缩放</button>
        <button onClick={() => show('port')}>端口映射</button>
        <span className="spacer" />
        <span>遥控</span>
        {keys.map(({ id, icon: Icon, name }) => (
          <button key={id} title={name} disabled={s.busy} onClick={() => s.run('key', id)}>
            <Icon size={15} />
          </button>
        ))}
      </div>
      <div className="adb-scroll">
        <div className="adb-overview">
          {groups.map(({ title, icon: Icon, keys }) => (
            <section key={title}>
              <h3>
                <Icon size={16} />
                {title}
              </h3>
              {keys.map((key) => (
                <div key={key}>
                  <span>{key}</span>
                  <span>{values[key] || '—'}</span>
                  <button title={'复制' + key} onClick={() => window.desktop.copyText(values[key] || '')}>
                    <Copy size={13} />
                  </button>
                </div>
              ))}
            </section>
          ))}
        </div>
      </div>
      <Status state={s}>{s.serial}</Status>
      {modal === 'font' && (
        <FieldDialog
          title="字体缩放"
          initial={values.字体缩放 || '1.0'}
          description="设置设备系统字体倍数，范围为 0.5 至 2，默认值为 1。"
          submit={(v) => s.run('font', v, '', true)}
          close={() => show('')}
        />
      )}
      {modal === 'port' && <Ports close={() => show('')} />}
    </>
  )
}

function Ports({ close }: { close: () => void }) {
  const s = useRead('ports')
  const [mode, setMode] = useState('forward')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  return (
    <FlatDialog title="TCP 端口映射" onCancel={close} width={494}>
      <div className="adb-bar">
        <select value={mode} onChange={(e) => setMode(e.target.value)}>
          <option value="forward">电脑 → 设备</option>
          <option value="reverse">设备 → 电脑</option>
        </select>
        <input placeholder="源端口" size={7} value={from} onChange={(e) => setFrom(e.target.value)} />→
        <input placeholder="目标端口" size={7} value={to} onChange={(e) => setTo(e.target.value)} />
        <button disabled={s.busy} onClick={() => s.run('mapPort', mode, from + ' ' + to, true)}>
          添加
        </button>
      </div>
      {s.data?.map((line) => {
        const [direction, a, b] = line.split(' ')
        return (
          <div className="adb-bar" key={line}>
            {direction === 'forward' ? '电脑 → 设备' : '设备 → 电脑'}　{a} → {b}
            <span className="spacer" />
            <button disabled={s.busy} onClick={() => s.run('unmapPort', direction, a, true)}>
              移除
            </button>
          </div>
        )
      })}
      <Status state={s}>共 {s.data?.length || 0} 条映射</Status>
    </FlatDialog>
  )
}
