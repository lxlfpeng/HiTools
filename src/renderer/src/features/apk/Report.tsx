import { antiTypes, packTypes } from '../../../../shared/apk'
import { useState, type ReactNode } from 'react'
import { Boxes, ChevronRight, Cpu, KeyRound, Layers3, Search } from 'lucide-react'
import { useToolDormant } from '../useDormant'
import { Copy } from '../shared'
import type { Analysis } from './analyze'

export function sizeText(bytes: number) {
  if (bytes < 1024) return bytes + ' B'
  return bytes < 1048576 ? (bytes / 1024).toFixed(1) + ' KiB' : (bytes / 1048576).toFixed(2) + ' MiB'
}
const tabs = ['概览', '第三方 SDK', '原生库', '组件', '权限', '签名', '加固检测', '安全特征']
const metrics = [Boxes, Cpu, Layers3, KeyRound]
const bool = (b: boolean | null | undefined) => (b == null ? '未声明' : b ? '是' : '否')
function Fields({ title, rows }: { title: string; rows: Record<string, string | null | undefined> }) {
  return (
    <section className="apk-fields">
      <h2>{title}</h2>
      <dl>
        {Object.entries(rows).map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value || '—'}</dd>
            {value && <Copy value={value} label="复制" />}
          </div>
        ))}
      </dl>
    </section>
  )
}

function Signatures({ report: r }: { report: Analysis }) {
  return (
    <div className="apk-body">
      <p className="apk-explain">
        签名方案　<strong>{r.signatures.schemes.join(' · ') || '未检出'}</strong>
        　仅解析签名信息，未验证签名有效性。
      </p>
      {r.signatures.warnings?.map((v, i) => (
        <p className="apk-warning" key={i}>
          {v}
        </p>
      ))}
      {!r.signatures.certificates.length && <p className="apk-no-results">未解析到签名证书</p>}
      {r.signatures.certificates.map((c, i) => (
        <Fields
          key={i}
          title={'证书 ' + (i + 1) + '　' + c.schemes.join(' / ')}
          rows={{
            主题: c.subject,
            颁发者: c.issuer,
            序列号: c.serialNumber.hex,
            生效时间: c.validity.notBefore,
            到期时间: c.validity.notAfter,
            签名算法: c.signatureAlgorithm.name,
            公钥:
              c.publicKey.algorithm +
              (c.publicKey.modulusSizeBits ? ' · ' + c.publicKey.modulusSizeBits + ' 位' : ''),
            'SHA-256': c.fingerprints.sha256,
            'SHA-1': c.fingerprints.sha1,
            MD5: c.fingerprints.md5
          }}
        />
      ))}
    </div>
  )
}

interface ListProps<T> {
  data: T[]
  search: (item: T) => string
  render: (item: T) => ReactNode
  filter?: (item: T) => string
  all?: string
  hint: string
  empty: string
}
function Results<T>({ data, search, render, filter, all, hint, empty }: ListProps<T>) {
  const [q, setQ] = useState('')
  const [kind, setKind] = useState('')
  const [limit, setLimit] = useState(100)
  const dormant = useToolDormant('apk')
  if (dormant) return null
  const words = q.trim().toLowerCase().split(/\s+/)
  const items = data.filter((item) => {
    if (kind && filter?.(item) !== kind) return false
    if (!q) return true
    const haystack = search(item).toLowerCase()
    return words.every((w) => haystack.includes(w))
  })
  return (
    <>
      <div className="apk-tools">
        <label>
          <Search size={15} />
          <input
            type="search"
            placeholder={hint}
            aria-label={hint}
            value={q}
            onChange={(e) => {
              setQ(e.target.value)
              setLimit(100)
            }}
          />
        </label>
        {filter && (
          <select
            aria-label={all}
            value={kind}
            onChange={(e) => {
              setKind(e.target.value)
              setLimit(100)
            }}
          >
            <option value="">{all}</option>
            {[...new Set(data.map(filter))].map((label) => (
              <option key={label}>{label}</option>
            ))}
          </select>
        )}
        <span>
          {items.length} / {data.length} 项
        </span>
      </div>
      <div className="apk-results" key={JSON.stringify([kind, q])}>
        {!items.length && <p className="apk-no-results">{data.length ? '没有匹配结果' : empty}</p>}
        {items.slice(0, limit).map((item, i) => (
          <div className="apk-row" key={i}>
            {render(item)}
          </div>
        ))}
        {items.length > limit && (
          <button className="apk-button apk-more" onClick={() => setLimit(limit + 100)}>
            显示更多（剩余 {items.length - limit} 项）
          </button>
        )}
      </div>
    </>
  )
}

function FeatureTab({ report: r, pack }: { report: Analysis; pack: boolean }) {
  const { dexCount, antiHits, partial } = r.inspection
  const version = r.rules.versions[pack ? 'pack' : 'anti']
  const categories = Object.entries(antiTypes)
  return (
    <>
      <div className="apk-feature-info">
        <div>
          <strong>
            {pack
              ? '命中 ' + r.packGroups.length + ' 组打包与加固特征'
              : '扫描 ' + dexCount + ' 个 DEX · 命中 ' + antiHits.length + ' 条特征'}
          </strong>
          <small title={version.revision}>ApkCheckPack · {version.revision.slice(0, 7)}</small>
        </div>
        <p>
          {pack
            ? '同一方案有多份独立证据时标为较高。单一线索为疑似，打包格式单独列出。均为静态推断。'
            : '静态匹配 DEX 中的字符串。命中不代表应用实际执行了检测，也不反映设备状态。'}
        </p>
      </div>
      {partial && (
        <p className="apk-warning">部分分包未能读取、路径过长或结果超过显示上限，仅展示部分证据。</p>
      )}
      {pack ? (
        <Results
          data={r.packGroups}
          hint="搜索厂商、路径或匹配特征"
          empty="未发现已知加固或打包特征"
          all="全部可信度"
          filter={(g) => g.confidence}
          search={(g) =>
            [
              g.label,
              g.source,
              g.confidence,
              ...g.evidence.flatMap((e) => [...e.paths, ...e.patterns, ...e.kinds.map((k) => packTypes[k])])
            ].join(' ')
          }
          render={(g) => (
            <div className="apk-hit">
              <div>
                <strong>{g.label}</strong>
                <span>
                  {g.confidence} · {g.evidence.length} 份证据
                </span>
              </div>
              {g.evidence.map((e, i) => (
                <section key={i}>
                  <small>
                    {g.source}　{e.kinds.map((k) => packTypes[k]).join(' / ')}　{e.patterns.join(' · ')}
                  </small>
                  {e.paths.map((path) => (
                    <code key={path}>{path}</code>
                  ))}
                </section>
              ))}
            </div>
          )}
        />
      ) : (
        <>
          <div className="apk-security-counts">
            {categories.map(([key, label]) => (
              <span key={key}>
                {label}　<strong>{antiHits.filter((h) => h.category === key).length}</strong>
              </span>
            ))}
          </div>
          <Results
            data={antiHits}
            hint="搜索类别、描述、命中字符串或文件"
            empty={dexCount ? '未发现已知安全检测特征' : '包内没有可扫描的 DEX 文件'}
            all="全部类别"
            filter={(h) => antiTypes[h.category]}
            search={(h) => [antiTypes[h.category], h.pattern, h.description, h.path].join(' ')}
            render={(h) => (
              <div className="apk-hit">
                <div>
                  <strong>{h.description}</strong>
                  <span>{antiTypes[h.category]}</span>
                </div>
                <code>{h.pattern}</code>
                <small>
                  {h.source}　{h.path}
                </small>
              </div>
            )}
          />
        </>
      )}
    </>
  )
}

function ListTab({ tab, report: r }: { tab: number; report: Analysis }) {
  if (tab === 1)
    return (
      <Results
        data={r.sdks}
        hint="搜索 SDK、开发商或命中特征"
        empty="未命中当前规则库中的 SDK 特征"
        all="全部来源"
        filter={(s) => s.source}
        search={(s) => [s.name, ...s.aliases, s.category, s.team, s.description, ...s.evidence].join(' ')}
        render={(s) => (
          <details>
            <summary>
              <ChevronRight />
              {s.icon ? <img src={s.icon} alt="" /> : <Boxes size={20} />}
              <div>
                <strong>{s.name}</strong>
                {s.team && <small>{s.team}</small>}
              </div>
              <span>{s.source}</span>
              <b>{s.evidence.length} 处命中</b>
            </summary>
            <div className="apk-details">
              <p>
                {s.category}
                {s.aliases.length > 0 ? ' · 别名 ' + s.aliases.join('、') : ''}
              </p>
              {s.description && <p>{s.description}</p>}
              {s.evidence.map((e, i) => (
                <code key={i}>{e}</code>
              ))}
            </div>
          </details>
        )}
      />
    )
  if (tab === 2)
    return (
      <Results
        data={r.libraries}
        hint="搜索库名、ABI 或 SDK"
        empty="未找到原生库"
        filter={(l) => l.abi}
        all="全部 ABI"
        search={(l) => [l.path, l.abi, l.sdkName || '未识别', l.sourceEntry].join(' ')}
        render={(l) => (
          <details>
            <summary>
              <ChevronRight />
              <div>
                <strong>{l.name}</strong>
                <small>{l.sdkName || '未识别'}</small>
              </div>
              <span>{l.abi}</span>
              <span>{sizeText(l.size)}</span>
              <b className={l.elf16kbAligned === false ? 'attention' : ''}>
                {l.elfPageSize ? 'ELF ' + sizeText(l.elfPageSize) : 'ELF 未知'}
              </b>
            </summary>
            <div className="apk-details">
              <code>
                {l.sourceEntry && l.sourceEntry + ' / '}
                {l.path}
              </code>
              <p>
                ELF 16 KB 对齐　{l.elf16kbAligned == null ? '未知' : bool(l.elf16kbAligned)}　 ·　ZIP 16 KB
                对齐　
                {l.zipCompression === 'deflate'
                  ? '已压缩，不适用'
                  : l.zip16kbAligned == null
                    ? '未知'
                    : bool(l.zip16kbAligned)}
              </p>
              <p>
                文件大小　{l.size.toLocaleString()} 字节　 ·　存储方式　{l.zipCompression}　 ·　ZIP 对齐　
                {l.zipAlignment ? l.zipAlignment + ' 字节' : '未知'}
              </p>
            </div>
          </details>
        )}
      />
    )
  if (tab === 3)
    return (
      <Results
        data={r.components}
        hint="搜索组件名、Action、进程或 SDK"
        empty="未找到应用组件"
        filter={(c) => c.type}
        all="全部类型"
        search={(c) =>
          [
            c.type,
            c.name,
            c.process,
            c.permission,
            c.authorities,
            c.targetActivity,
            c.sdkName,
            ...c.actions
          ].join(' ')
        }
        render={(c) => (
          <details>
            <summary>
              <ChevronRight />
              <div>
                <strong>{c.name}</strong>
                {c.sdkName && <small>{c.sdkName}</small>}
              </div>
              <span>{c.type}</span>
              <b>{c.exported == null ? '导出未声明' : c.exported ? '已导出' : '未导出'}</b>
            </summary>
            <div className="apk-details">
              <p>
                启用声明　{bool(c.enabled)}　 ·　导出声明　{bool(c.exported)}
              </p>
              {Object.entries({
                权限: c.permission,
                进程: c.process,
                Authorities: c.authorities,
                目标组件: c.targetActivity
              }).map(
                ([key, value]) =>
                  value && (
                    <code key={key}>
                      {key}　{value}
                    </code>
                  )
              )}
              {c.actions.map((a) => (
                <code key={a}>Action　{a}</code>
              ))}
            </div>
          </details>
        )}
      />
    )
  return (
    <Results
      data={r.permissions}
      hint="搜索声明的权限"
      empty="未发现权限声明"
      search={(p) => p}
      render={(p) => (
        <div className="apk-permission">
          <KeyRound size={15} />
          <code>{p}</code>
          <Copy value={p} />
        </div>
      )}
    />
  )
}

export function Report({ report: r, file }: { report: Analysis; file: Pick<File, 'name' | 'size'> }) {
  const [tab, setTab] = useState(0)
  const dormant = useToolDormant('apk')
  if (dormant && (tab === 0 || tab === 5)) return null
  const features = r.buildFeatures
  const counts = [r.sdks.length, r.libraries.length, r.components.length, r.permissions.length]
  return (
    <>
      <div className="apk-tabs" role="tablist" aria-label="分析结果">
        {tabs.map((label, index) => (
          <button role="tab" key={label} aria-selected={tab === index} onClick={() => setTab(index)}>
            {label}
          </button>
        ))}
      </div>
      {r.rules.warnings.map((message) => (
        <p className="apk-warning" key={message}>
          {message}
        </p>
      ))}
      {r.archive && (
        <p className="apk-warning">
          共 {r.archive.apkEntries.length} 个 APK，主包为 {r.archive.analyzedEntry}
          。原生库、加固和安全特征跨包汇总，其余信息以主包为准。
        </p>
      )}
      {tab === 0 ? (
        <div className="apk-body">
          <div className="apk-metrics">
            {metrics.map((Icon, i) => (
              <button key={i} onClick={() => setTab(i + 1)}>
                <Icon size={19} />
                <span>{tabs[i + 1]}</span>
                <strong>{counts[i]}</strong>
              </button>
            ))}
          </div>
          <div className="apk-shortcuts">
            <button onClick={() => setTab(6)}>
              <div>
                <strong>加固与打包特征 · {r.packGroups.length} 组</strong>
                <p>
                  {r.packGroups
                    .slice(0, 3)
                    .map((g) => g.label + '（' + g.confidence + '）')
                    .join('、') || '未发现已知特征'}
                  {r.packGroups.length > 3 ? '…' : ''}
                </p>
              </div>
              <ChevronRight size={14} />
            </button>
            <button onClick={() => setTab(7)}>
              <div>
                <strong>安全检测特征 · {r.inspection.antiHits.length} 条</strong>
                <p>
                  {[...new Set(r.inspection.antiHits.map((h) => antiTypes[h.category]))].join('、') ||
                    (r.inspection.dexCount ? '未发现已知特征' : '没有可扫描的 DEX')}
                </p>
              </div>
              <ChevronRight size={14} />
            </button>
          </div>
          {r.inspection.partial && <p className="apk-warning">扫描不完整，部分证据可能缺失。</p>}
          <div className="apk-columns">
            <Fields
              title="应用信息"
              rows={{
                应用名称: r.appName,
                包名: r.packageName,
                版本名称: r.versionName,
                版本号: r.versionCode,
                文件名称: file.name,
                文件大小: sizeText(file.size),
                签名方案: r.signatures.schemes.join(' / ')
              }}
            />
            <Fields
              title="平台与构建"
              rows={{
                开发框架: r.frameworks.join(' / ') || '未检出',
                'DEX 文件': String(r.inspection.dexCount),
                '最低 SDK': r.minSdk,
                '目标 SDK': r.targetSdk,
                '编译 SDK': r.compileSdk,
                'CPU 架构': r.abis.join(' / ') || '未发现原生库',
                Kotlin: features.kotlinDetected ? features.kotlinVersion || '已检测到' : '未检出',
                Compose: features.composeDetected ? features.composeVersion || '已检测到' : '未检出',
                Gradle: features.gradleVersion,
                AGP: features.agpVersion
              }}
            />
          </div>
          {r.archive && (
            <details className="apk-archive">
              <summary>查看分包列表</summary>
              {r.archive.apkEntries.map((name, i) => (
                <code key={i}>{name}</code>
              ))}
            </details>
          )}
        </div>
      ) : tab >= 6 ? (
        <FeatureTab key={tab} report={r} pack={tab === 6} />
      ) : tab === 5 ? (
        <Signatures report={r} />
      ) : (
        <ListTab tab={tab} key={tab} report={r} />
      )}
    </>
  )
}
