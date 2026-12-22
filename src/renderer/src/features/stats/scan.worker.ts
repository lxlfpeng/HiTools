import type { QuickFeatures } from '../../../../shared/adb'
import { quickInfo } from './quick'
import type { RuleSnapshot } from '../../../../shared/apk'
import { compileInspector } from '../apk/inspect'
import { createMatcher, parseApk } from '../apk/analyze'
import { features, summarize, type RecordData } from './model'

let rules: RuleSnapshot
let inspectionFactory: ReturnType<typeof compileInspector> | undefined
let match: ReturnType<typeof createMatcher>
export type Work = { pkg: string; input: File | RecordData | QuickFeatures }
export type Output = Pick<RecordData, 'info' | 'data'>

self.onmessage = async ({ data }: { data: Work & { rules?: RuleSnapshot } }) => {
  try {
    if (data.rules) {
      rules = data.rules
      inspectionFactory = undefined
      match = createMatcher(rules)
    }
    const { input, pkg } = data
    if (input instanceof File) {
      const { info, inspection } = await parseApk(
        await input.arrayBuffer(),
        (inspectionFactory ??= compileInspector(rules))
      )
      if (info.packageName !== pkg) throw Error('安装包与所选应用不符')
      self.postMessage({ info: features(info), data: summarize(match(info, inspection)) })
    } else if ('manifest' in input) {
      const info = quickInfo(input)
      if (info.packageName !== pkg) throw Error('安装包与所选应用不符')
      const data = summarize(match(info))
      data.partial = input.partial
      self.postMessage({ info: features(info), data })
    } else {
      // Only SDK rules changed. Keep the original DEX/path findings and completeness.
      const { sdk, identities, unknown, iconNames, references } = summarize(match(input.info))
      self.postMessage({
        info: input.info,
        data: { ...input.data, sdk, identities, unknown, iconNames, references }
      })
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : ''
    self.postMessage({
      error: message.includes('budget')
        ? '解压数据超出 1 GiB 限制'
        : /规则库|所选应用/.test(message)
          ? message
          : '无法解析安装包'
    })
  }
}
