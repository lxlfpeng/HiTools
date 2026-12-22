import type { Analysis } from './analyze.ts'
import { antiTypes, packTypes } from '../../../../shared/apk.ts'

export type Format = 'json' | 'html' | 'md'
type Section = [string, string[], unknown[][]]
const escape = (s: unknown) =>
  String(s ?? '—')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
const markdown = (s: unknown) =>
  escape(s)
    .replace(/[\r\n]+/g, ' ')
    .replace(/[\\|`*_[\]~]/g, '\\$&')
export function renderReport(format: Format, r: Analysis, file: Pick<File, 'name' | 'size'>) {
  const { sdks } = r
  const { packHits, antiHits, partial, dexCount } = r.inspection
  const { rules, signatures, buildFeatures: f } = r
  const notes = [
    '静态特征仅供核对，不能证明应用实际行为。签名信息未作有效性验证。',
    ...rules.warnings,
    ...(signatures.warnings ?? [])
  ]
  if (partial) notes.push('仅展示部分证据，存在未读取的分包、过长路径或结果截断。')
  if (r.archive) notes.push('原生库、加固与安全特征跨包汇总，其他信息以主包为准。')
  const name = file.name
  if (format === 'json')
    return (
      JSON.stringify(
        {
          schema: 1,
          file: { name, size: file.size },
          notes,
          ...r,
          icon: undefined,
          iconNames: undefined,
          references: undefined,
          sdks: sdks.map((sdk) => ({ ...sdk, icon: undefined }))
        },
        null,
        2
      ) + '\n'
    )
  const title = 'APK 分析报告 · ' + (r.appName || r.packageName || name)
  const sections: Section[] = [
    [
      '概览',
      ['项目', '内容'],
      [
        ['应用名称', r.appName],
        ['包名', r.packageName],
        ['版本', [r.versionName, r.versionCode].join(' / ')],
        ['安装包', name],
        ['字节数', file.size],
        ['最低 / 目标 / 编译 SDK', [r.minSdk, r.targetSdk, r.compileSdk].join(' / ')],
        ['CPU 架构', r.abis.join(' / ')],
        ['开发框架', r.frameworks.join('、') || '未检出'],
        ['Kotlin', f.kotlinDetected ? f.kotlinVersion || '已检出' : '未检出'],
        ['Compose', f.composeDetected ? f.composeVersion || '已检出' : '未检出'],
        ['Gradle / AGP', [f.gradleVersion || '—', f.agpVersion || '—'].join(' / ')],
        ['签名方案', signatures.schemes.join(' / ')],
        ['DEX 文件数', dexCount],
        [
          'SDK / 原生库 / 组件 / 权限',
          [sdks.length, r.libraries.length, r.components.length, r.permissions.length].join(' / ')
        ],
        ['LibChecker', 'v' + rules.dataVersion + ' · ' + rules.versions.sdk.revision],
        ['加固规则', rules.versions.pack.revision],
        ['安全规则', rules.versions.anti.revision],
        ['自定义规则', rules.customCount]
      ]
    ],
    [
      '加固与打包',
      ['名称', '来源', '可信度', '独立证据数'],
      r.packGroups.map((g) => [g.label, g.source, g.confidence, g.evidence.length])
    ],
    [
      '匹配证据',
      ['名称', '来源', '方式', '特征', '路径'],
      packHits.map((h) => [h.label, h.source, packTypes[h.kind], h.pattern, h.path])
    ],
    [
      '安全特征',
      ['类别', '说明', '特征', '文件', '来源'],
      antiHits.map((h) => [antiTypes[h.category], h.description, h.pattern, h.path, h.source])
    ],
    [
      '第三方 SDK',
      ['名称', '开发方', '来源', '证据', '说明'],
      sdks.map((s) => [s.name, s.team, s.source, s.evidence.join(' · '), s.description])
    ],
    [
      '原生库',
      ['文件', 'ABI', 'SDK', '大小', 'ELF 页大小', 'ZIP 对齐'],
      r.libraries.map((l) => [
        [l.sourceEntry, l.path].filter(Boolean).join(' / '),
        l.abi,
        l.sdkName,
        l.size,
        l.elfPageSize,
        l.zipAlignment
      ])
    ],
    [
      '组件',
      ['类型', '名称', 'SDK', '进程', '导出', '权限', 'Action'],
      r.components.map((c) => [
        c.type,
        c.name,
        c.sdkName,
        c.process,
        c.exported,
        c.permission,
        c.actions.join('、')
      ])
    ],
    ['权限', ['清单声明'], r.permissions.map((p) => [p])],
    [
      '签名',
      ['主体', '颁发者', '序列号', '有效期', '算法', 'SHA-256', 'SHA-1', 'MD5'],
      signatures.certificates.map((c) => [
        c.subject,
        c.issuer,
        c.serialNumber.hex,
        c.validity.notBefore + ' — ' + c.validity.notAfter,
        c.signatureAlgorithm.name,
        c.fingerprints.sha256,
        c.fingerprints.sha1,
        c.fingerprints.md5
      ])
    ]
  ]
  if (r.archive)
    sections.push([
      '分包',
      ['文件', '类型'],
      r.archive.apkEntries.map((p) => [p, p === r.archive?.analyzedEntry ? '主包' : '分包'])
    ])
  if (format === 'md') {
    const row = (cells: unknown[]) => '| ' + cells.map(markdown).join(' | ') + ' |'
    return (
      [
        '# ' + markdown(title),
        ...notes.map((n) => '> ' + markdown(n)),
        ...sections.map(
          ([section, headers, rows]) =>
            '## ' +
            section +
            '\n\n' +
            (rows.length ? [row(headers), row(headers.map(() => '---')), ...rows.map(row)].join('\n') : '无')
        )
      ].join('\n\n') + '\n'
    )
  }
  const row = (cells: unknown[], tag = 'td') =>
    '<tr>' + cells.map((x) => '<' + tag + '>' + escape(x) + '</' + tag + '>').join('') + '</tr>'
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'">
<title>${escape(title)}</title><style>
body{max-width:1180px;margin:auto;padding:4vw;font:15px/1.6 system-ui;color:#20354b;overflow-wrap:anywhere}h1{font-size:25px}h2{font-size:18px;margin-top:32px}small{color:#235d8f;letter-spacing:2px}p{color:#51687e}div{overflow:auto}table{border-collapse:collapse;font-size:14px;width:100%;table-layout:fixed}td,th{padding:9px 12px;border:1px solid #dae3ed;text-align:left;vertical-align:top}th{background:#edf4fb}tr:nth-child(even){background:#f8fafc}tr{break-inside:avoid}h2{break-after:avoid}
</style><body><small>HiTools · Android</small><h1>${escape(title)}</h1>${notes.map((n) => '<p>' + escape(n) + '</p>').join('')}
${sections.map(([section, headers, rows]) => '<h2>' + section + '</h2>' + (rows.length ? '<div><table><thead>' + row(headers, 'th') + '</thead><tbody>' + rows.map((r) => row(r)).join('') + '</tbody></table></div>' : '<p>无</p>')).join('')}</body></html>`
}
