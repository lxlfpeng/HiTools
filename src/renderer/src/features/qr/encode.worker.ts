import { encodeQr } from './encode'

self.onmessage = ({ data }) => {
  try {
    self.postMessage({ modules: encodeQr(data.text, data.level) })
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : '二维码生成失败' })
  }
}
