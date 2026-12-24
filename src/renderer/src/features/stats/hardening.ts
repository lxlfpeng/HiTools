import type { RuleSnapshot } from '../../../../shared/apk.ts'

// Keep the rules used for matching and for quick-cache invalidation identical.
export function quickRules({ pack, custom }: RuleSnapshot) {
  return {
    pack: pack
      .map((r) => ({ ...r, jclass: [] }))
      .filter((r) => r.sopath.length || r.soname.length || r.soregex.length || r.other.length),
    custom: custom.filter((r) => r.type >= 10 && r.type <= 12),
    anti: []
  }
}

// ApkCheckPack also reports container formats and ordinary SDKs in the APK report.
export const nonHardening = new Set(['XAPK内嵌', '腾讯Bugly', 'OPPO安全检测SDK'])

const vendors = ['腾讯', '阿里', '爱加密', '梆梆安全', '娜迦', 'OPPO', '网易易盾']
export function packVendor(label: string) {
  return vendors.find((vendor) => label.startsWith(vendor)) ?? label
}

const descriptions = new Map([
  ['腾讯', '腾讯的加固规则包括乐固、御安全和手游加固。多个版本可能使用相同的原生库。'],
  ['阿里', '阿里加固、阿里云加固和聚安全归入同一组。部分产品共用相同的库名。'],
  ['360加固', '360 加固保的识别线索包括 jiagu 和 jgdtc 系列原生库。'],
  ['爱加密', '爱加密包含多个版本的加固方案，不同版本的加载库和资源文件可能不同。'],
  ['梆梆安全', '梆梆安全的免费版、企业版和定制版归入同一组。'],
  ['网易易盾', '网易易盾的加固规则可通过 libnesec.so 等特征识别。']
])
export function packDescription(name: string) {
  return (
    descriptions.get(name) ??
    '命中「' + name + '」的加固规则。加固通常用于保护应用代码，降低代码被提取或篡改的风险。'
  )
}
