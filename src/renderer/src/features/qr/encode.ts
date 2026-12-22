import { Ecc, Mode, QrCode, QrSegment } from '@rc-component/qrcode/lib/libs/qrcodegen.js'
import { maxLength, tooLong, type Level } from './image.ts'

const correction = { L: Ecc.LOW, M: Ecc.MEDIUM, Q: Ecc.QUARTILE, H: Ecc.HIGH }

export function encodeQr(text: string, level: Level) {
  if (!text) throw Error('请输入文本或网址')
  if (text.length > maxLength) throw Error(tooLong)
  const segments = QrSegment.makeSegments(text)
  // Declare UTF-8 for byte mode. Keep the user's exact error correction level.
  if (segments[0].mode === Mode.BYTE) segments.unshift(QrSegment.makeEci(26))
  try {
    return QrCode.encodeSegments(segments, correction[level], 1, 40, -1, false).getModules()
  } catch (error) {
    if (error instanceof RangeError && error.message === 'Data too long')
      throw Error(level === 'L' ? tooLong : tooLong + '或降低纠错等级')
    throw error
  }
}
