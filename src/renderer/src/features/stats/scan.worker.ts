import type { QuickFeatures } from '../../../../shared/adb'
import { quickInfo, quickInspector } from './quick'
import type { RuleSnapshot } from '../../../../shared/apk'
import { compileInspector } from '../apk/inspect'
import { createMatcher, parseApk } from '../apk/analyze'
import { nonHardening } from './hardening'
import { features, quickSignature, summarize, type RecordData } from './model'

let rules: RuleSnapshot
let inspectionFactory: ReturnType<typeof compileInspector> | undefined
let inspectLibraries: ReturnType<typeof quickInspector> | undefined
let match: ReturnType<typeof createMatcher>
export type Work = { pkg: string; input: File | RecordData | QuickFeatures }
export type Output = Pick<RecordData, 'info' | 'data'>

self.onmessage = async ({ data }: { data: Work & { rules?: RuleSnapshot } }) => {
  try {
    if (data.rules) {
      rules = data.rules
      inspectionFactory = undefined
      inspectLibraries = undefined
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
    } else if ('manifest' in input || input.inspection === quickSignature) {
      const info = 'manifest' in input ? quickInfo(input) : input.info
      if (info.packageName !== pkg) throw Error('安装包与所选应用不符')
      const inspect = (inspectLibraries ??= quickInspector(rules))
      const inspection = inspect(info.nativeLibraries)
      inspection.partial ||= 'manifest' in input && input.partial
      self.postMessage({ info: features(info), data: summarize(match(info, inspection)) })
    } else {
      // Only SDK rules changed. Keep the original DEX/path findings and completeness.
      const { sdk, identities, unknown, iconNames, references } = summarize(match(input.info))
      self.postMessage({
        info: input.info,
        data: {
          ...input.data,
          pack: input.data.pack.filter((name) => !nonHardening.has(name)),
          sdk,
          identities,
          unknown,
          iconNames,
          references
        }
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
