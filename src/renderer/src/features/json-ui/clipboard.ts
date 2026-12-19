import { alertUser } from '../../components/FlatDialog'

// Keep isolated UTF-16 code units as JSON escapes across the native clipboard boundary.
export function clipboardText(text: string) {
  return text.replace(/[\ud800-\udfff]/gu, (c) => '\\u' + c.charCodeAt(0).toString(16))
}

export async function copyText(text: string) {
  try {
    await window.desktop.copyText(clipboardText(text))
  } catch {
    alertUser('复制失败', '无法写入剪贴板，请在当前窗口重试。')
  }
}
