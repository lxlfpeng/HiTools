import type { RuleSnapshot } from '../../../../shared/apk'
import { analyze } from './analyze'

self.onmessage = async ({ data }: { data: { file: File; rules: RuleSnapshot } }) => {
  try {
    const bytes = await data.file.arrayBuffer()
    self.postMessage({ stage: '正在解析应用与匹配 SDK…' })
    const result = await analyze(bytes, data.rules)
    self.postMessage({ result })
  } catch (error) {
    const reason = error instanceof Error ? error.message : ''
    self.postMessage({
      error: reason.includes('budget')
        ? '解压数据超出 1 GiB 限制。'
        : reason.includes('规则库')
          ? '规则库格式异常。'
          : '无法解析安装包，请检查文件是否完整且包含有效的 AndroidManifest.xml。'
    })
  }
}
