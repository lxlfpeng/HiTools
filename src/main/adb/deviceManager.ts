import { BrowserWindow, nativeTheme } from 'electron'
import { join } from 'node:path'
import { isIPv4 } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import type { DeviceInfo } from '../../shared/adb'
import { client, deviceAt, run } from './client.ts'

export function createDeviceManager(owner: BrowserWindow) {
  const win = new BrowserWindow({
    title: '设备管理器',
    width: 960,
    height: 640,
    minWidth: 760,
    minHeight: 500,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#292c2f' : '#ffffff',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false
    }
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  const syncTheme = () => win.webContents.send('adb:manager-theme', nativeTheme.themeSource)
  nativeTheme.on('updated', syncTheme)
  win.webContents.on('did-finish-load', syncTheme)
  win.once('closed', () => nativeTheme.off('updated', syncTheme))
  win.once('ready-to-show', () => win.show())
  const url = new URL(owner.webContents.getURL())
  url.hash = 'devices'
  void win.loadURL(url.href)
  return win
}

type Adb = ReturnType<typeof client>
export async function deviceInfo(adb: Adb): Promise<DeviceInfo> {
  const properties = new Map<string, string>()
  for (const line of (await adb.shell('getprop')).split(/\r?\n/)) {
    const pair = line.match(/^\[([^\]]+)\]: \[(.*)\]$/)
    if (pair) properties.set(pair[1], pair[2])
  }
  const get = (name: string) => properties.get('ro.' + name)?.trim() || ''
  const model = get('product.model')
  const brand = get('product.manufacturer')
  const market = [
    'oppo.market.name',
    'config.marketing_name',
    'vendor.oplus.market.enname',
    'vivo.market.name',
    'product.marketname',
    'asus.product.mkt_name'
  ]
    .map(get)
    .find(Boolean)
  return {
    hardware: get('serialno') || get('boot.serialno'),
    name:
      market ||
      (model.toLowerCase().startsWith(brand.toLowerCase()) ? model : [brand, model].join(' ').trim()),
    version: get('build.version.release'),
    sdk: get('build.version.sdk')
  }
}

async function wifiAddress(adb: Adb) {
  const wifi = await adb.shell('ip -4 addr show wlan0')
  const ip = wifi.match(/\binet\s+([\d.]+)\//)?.[1]
  if (!ip || !isIPv4(ip) || ip.startsWith('127.') || ip === '0.0.0.0')
    throw Error('请先将设备接入与电脑相同的 Wi-Fi')
  return ip + ':5555'
}

export async function wirelessMode(
  adb: Adb,
  path: string,
  confirm: (message: string) => Promise<boolean>,
  sameServer: () => boolean,
  isOpen: () => boolean
) {
  const current = () => sameServer() && isOpen()
  const hardware = await adb.verifyTarget()
  if (!hardware || hardware === 'unknown') throw Error('无法核对硬件序列号，请通过无线调试手动配对')
  const address = await wifiAddress(adb)
  if (!(await confirm('将重启设备的 ADB 服务并在 ' + address + ' 开启无线调试。仅在可信网络中继续。')))
    return ''
  if (!current()) throw Error('设备连接已变化，请重新选择')
  if ((await wifiAddress(adb)) !== address) throw Error('设备 IP 地址已变化，请重新确认无线模式')
  await adb.verifyTarget()
  const result = await adb.text(['tcpip', '5555'])
  if (/error|failed|cannot/i.test(result)) throw Error(result)
  // An offline transport may become ready only after an "already connected" retry.
  // Remember ownership across attempts, but never disconnect a replacement transport.
  let created = false
  let ownedId: string | undefined
  try {
    for (const wait of [500, 1000, 1500]) {
      await delay(wait)
      if (!current()) throw Error('ADB 已切换，无线连接已取消')
      const response = await run(path, ['connect', address], 6000).then(
        (out) => out.toString().trim(),
        () => ''
      )
      if (!/^(already )?connected to /i.test(response)) continue
      if (/^connected to /i.test(response)) {
        created = true
        ownedId = undefined
      }
      const live = await deviceAt(path, address)
      if (created && !ownedId) ownedId = live?.transportId
      if (live?.state !== 'device') continue
      const wireless = client(path, address, live.transportId, current)
      const actual = await wireless.verifyTarget()
      if (!current()) throw Error('ADB 已切换，无线连接已取消')
      if (actual !== hardware) throw Error('无线设备身份与所选 USB 设备不符，请检查 IP 地址')
      return address
    }
    throw Error('无线模式已开启，未能确认连接，请检查设备后手动连接 ' + address)
  } catch (error) {
    // Closing the manager cancels verification, but the new transport still belongs to us.
    if (ownedId && sameServer()) {
      const live = await deviceAt(path, address).catch(() => undefined)
      if (live?.transportId === ownedId && sameServer())
        await run(path, ['disconnect', address], 3000).catch(() => {})
    }
    throw error
  }
}
