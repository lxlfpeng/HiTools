import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState } from 'react'
import { RefreshCw, Wifi, WifiOff, KeyRound, QrCode } from 'lucide-react'
import type { AdbResults, QrPairProgress } from '../../../../shared/adb'
import { FlatDialog } from '../../components/FlatDialog'
import { encodeQr } from '../qr/encode'
import { drawQr } from '../qr/image'
import { bridge, reason } from './common'
import './wirelessPair.scss'

function PairCode({ payload, expiresAt }: Extract<QrPairProgress, { stage: 'waiting' }>) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [now, tick] = useState(Date.now)
  const remaining = Math.max(0, Math.ceil((expiresAt - now) / 1000))
  useLayoutEffect(() => {
    const canvas = ref.current!
    const modules = encodeQr(payload, 'M')
    canvas.width = canvas.height = (modules.length + 8) * 5
    drawQr(canvas.getContext('2d')!, modules, canvas.width)
  }, [payload])
  useEffect(() => {
    const timer = setInterval(() => tick(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  return (
    <>
      <canvas ref={ref} hidden={!remaining} role="img" aria-label="无线调试配对二维码" />
      <span className="qr-pair-time">
        {remaining ? '等待扫码 · ' + remaining + ' 秒后失效' : '二维码已过期'}
      </span>
    </>
  )
}

type Props = {
  initialHost: string
  close: () => void
  done: (result: AdbResults['qrPair'], message: string) => void
}

const methods = [
  { id: 'qr', label: '扫码配对', Icon: QrCode },
  { id: 'code', label: '配对码配对', Icon: KeyRound }
] as const
type Method = (typeof methods)[number]['id']

export function WirelessPairDialog({ initialHost, close, done }: Props) {
  const prefix = useId()
  const [method, setMethod] = useState<Method>('qr')
  const [host, setHost] = useState(initialHost)
  const [port, setPort] = useState('')
  const [code, setCode] = useState('')
  const [busy, pending] = useState(false)
  const [revision, refresh] = useState(0)
  const [state, update] = useState<QrPairProgress>()
  const [error, fail] = useState('')
  const working = busy || state?.stage === 'pairing' || state?.stage === 'connecting'
  const complete = useEffectEvent((result: AdbResults['qrPair']) => {
    done(
      result,
      result.serial
        ? '已配对并连接 ' + result.serial
        : '已配对，暂未检测到设备上线。请用无线调试页的连接端口连接。'
    )
  })
  useEffect(() => {
    if (method !== 'qr') return
    let active = true
    const id = crypto.randomUUID()
    const off = bridge.onQrPair((current, progress) => {
      if (current === id) update(progress)
    })
    bridge.run('', 'qrPair', id).then(
      (result) => {
        if (active) complete(result)
      },
      (e) => {
        if (active) {
          update(undefined)
          fail(reason(e))
        }
      }
    )
    return () => {
      active = false
      off()
      void bridge.run('', 'cancelQrPair', id).catch(() => {})
    }
  }, [method, revision])

  function switchMethod(next: Method) {
    if (working || next === method) return
    update(undefined)
    fail('')
    setCode('')
    setMethod(next)
  }

  const ready = host.trim() && +port > 0 && +port <= 65535 && code.length === 6 && !busy
  async function pair() {
    if (!ready) return
    pending(true)
    fail('')
    try {
      await bridge.run('', 'connect', host.trim() + ':' + port, code)
      done({ host: host.trim() }, '配对成功，请使用无线调试页的连接端口连接')
    } catch (e) {
      fail(reason(e))
      setCode('')
    } finally {
      pending(false)
    }
  }

  return (
    <FlatDialog
      title="无线配对"
      width={420}
      onCancel={() => {
        if (!busy) close()
      }}
    >
      <div className="wireless-pair">
        <div role="tablist" aria-label="配对方式">
          {methods.map(({ id, label, Icon }) => (
            <button
              key={id}
              id={prefix + id}
              role="tab"
              type="button"
              aria-selected={method === id}
              aria-controls={prefix + 'panel'}
              tabIndex={method === id ? 0 : -1}
              disabled={working && method !== id}
              onClick={() => switchMethod(id)}
              onKeyDown={(e) => {
                if (working || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
                e.preventDefault()
                const next = e.key === 'Home' ? 'qr' : e.key === 'End' ? 'code' : id === 'qr' ? 'code' : 'qr'
                switchMethod(next)
                document.getElementById(prefix + next)?.focus()
              }}
            >
              <Icon size={15} aria-hidden="true" />
              {label}
            </button>
          ))}
        </div>
        <div role="tabpanel" id={prefix + 'panel'} aria-labelledby={prefix + method}>
          {method === 'qr' ? (
            <>
              <p>
                手机与电脑连接同一局域网。在手机「开发者选项 → 无线调试」中选择
                <strong>「使用二维码配对设备」</strong>。
              </p>
              <div className="pair-scan">
                {state?.stage === 'waiting' ? (
                  <PairCode {...state} />
                ) : error ? (
                  <>
                    <WifiOff size={30} />
                    <p role="alert">{error}</p>
                  </>
                ) : (
                  <>
                    <Wifi size={32} />
                    <span role="status">
                      {state?.stage === 'connecting'
                        ? '配对成功，正在连接设备…'
                        : state?.stage === 'pairing'
                          ? '已扫码，正在配对…'
                          : '正在准备二维码…'}
                    </span>
                  </>
                )}
              </div>
              <button
                className="pair-refresh"
                disabled={working}
                onClick={() => {
                  update(undefined)
                  fail('')
                  refresh((n) => n + 1)
                }}
              >
                <RefreshCw size={14} />
                刷新二维码
              </button>
            </>
          ) : (
            <form
              onChange={() => fail('')}
              onSubmit={(e) => {
                e.preventDefault()
                void pair()
              }}
            >
              <p>
                在手机「无线调试」中选择<strong>「使用配对码配对设备」</strong>，填写弹窗中的 IP
                地址、配对端口和六位配对码。
              </p>
              <div className="pair-fields">
                <div className="pair-address">
                  <label>
                    IP 地址
                    <input
                      className="rename-field"
                      aria-label="配对 IP 地址"
                      disabled={busy}
                      placeholder="192.168.1.10"
                      value={host}
                      onChange={(e) => setHost(e.target.value)}
                    />
                  </label>
                  <label>
                    配对端口
                    <input
                      className="rename-field"
                      aria-label="配对端口"
                      disabled={busy}
                      placeholder="端口号"
                      value={port}
                      inputMode="numeric"
                      maxLength={5}
                      onChange={(e) => setPort(e.target.value.replace(/\D/g, ''))}
                    />
                  </label>
                </div>
                <label>
                  六位配对码
                  <input
                    className="rename-field"
                    aria-label="六位配对码"
                    disabled={busy}
                    autoComplete="off"
                    type="password"
                    inputMode="numeric"
                    maxLength={6}
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                  />
                </label>
                {error ? (
                  <p role="alert">{error}</p>
                ) : (
                  <p className="pair-tip">配对完成后，请使用无线调试主页的连接端口连接。</p>
                )}
              </div>
              <button className="pair-submit" type="submit" disabled={!ready}>
                {busy ? '正在配对…' : '开始配对'}
              </button>
            </form>
          )}
        </div>
      </div>
    </FlatDialog>
  )
}
