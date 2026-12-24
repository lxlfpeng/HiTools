import { useMemo, useState } from 'react'
import { packVendor } from './hardening'
import { explain, packExamples } from './explain'
import { ExplanationPanel } from './Explanation'
import { permissionInfo } from './permissions'
import { FeatureIcon } from './FeatureIcon'
import { scanCatalog } from './icons'
import { useToolDormant } from '../useDormant'
import { AppIcon } from './AppIcon'
import { VirtualList } from './VirtualList'
import { ChevronRight, PackageSearch, Search, RefreshCw } from 'lucide-react'
import {
  aggregate,
  groupIconName,
  appLabel,
  dimensions,
  keys,
  type Row,
  type ScanMode,
  type Group,
  type Summary,
  type Dimension
} from './model'

const sections = { ...dimensions, apps: '应用列表' }
type Section = keyof typeof sections
const tabs: Section[] = [...keys.filter((key) => key !== 'pack'), 'apps', 'pack']
type Tag = { id: string; name: string; category?: string }
type TagLine = { kind: Dimension; tags: Tag[]; total: number }

// Pack chips into fixed-height lines without mounting all of the buttons for measurement.
function tagLines(data: Summary | undefined, quick: boolean, width: number) {
  const lines: TagLine[] = []
  if (!data || !width) return lines
  const ctx = document.createElement('canvas').getContext('2d')!
  ctx.font = '12px ' + getComputedStyle(document.body).fontFamily
  for (const kind of keys) {
    if (quick && kind === 'security') continue
    const total = data[kind].length
    lines.push({ kind, tags: [], total })
    let remaining = 0
    for (const [index, name] of data[kind].entries()) {
      const iconWidth = kind === 'security' ? 0 : 18
      const size = Math.ceil(ctx.measureText(name).width) + 14 + iconWidth
      if (size > remaining) {
        lines.push({ kind, tags: [], total })
        remaining = width
      }
      const tag =
        kind === 'sdk' ? data.identities[index] : { id: kind === 'pack' ? packVendor(name) : name, name }
      lines.at(-1)!.tags.push(tag)
      remaining -= size + 5
    }
  }
  return lines
}

interface Props {
  catalog: string
  mode: ScanMode
  rows: Row[]
  open?: (pkg: string) => void
  addRule: (name: string) => void
  reanalyze?: (pkg: string) => void
}

function useFilters() {
  const [section, setSection] = useState<Section>('sdk')
  const [category, filterCategory] = useState('')
  const [filter, setFilter] = useState('')
  const [selected, select] = useState('')
  const [app, pick] = useState('')
  const [origin, setOrigin] = useState('')
  const [failed, errorsOnly] = useState(false)
  return {
    section,
    setSection,
    category,
    filterCategory,
    filter,
    setFilter,
    selected,
    select,
    app,
    pick,
    origin,
    setOrigin,
    failed,
    errorsOnly
  }
}

export function Results(props: Props) {
  const filters = useFilters()
  const dormant = useToolDormant('stats')
  return dormant ? null : <ActiveResults {...props} filters={filters} />
}

// Derived indices and decoded SVGs belong to the view, not the scan or its cache.
function ActiveResults({
  rows,
  open,
  addRule,
  reanalyze,
  mode,
  catalog,
  filters
}: Props & { filters: ReturnType<typeof useFilters> }) {
  const {
    section,
    setSection,
    category,
    filterCategory,
    filter,
    setFilter,
    selected,
    select,
    app,
    pick,
    origin,
    setOrigin,
    failed,
    errorsOnly
  } = filters
  const { details, icons } = useMemo(() => scanCatalog(catalog), [catalog])
  const stats = useMemo(() => aggregate(rows), [rows])
  const quick = mode === 'quick'
  const visible = (s: Section) => !quick || s !== 'security'
  const query = filter.trim().toLowerCase()
  const matches = (r: Row) => (appLabel(r) + ' ' + r.id).toLowerCase().includes(query)
  const byCategory = (g: Group) =>
    section !== 'sdk' ||
    !category ||
    (category === '-base' ? g.category !== 'Android 基础库' : g.category === category)
  const matchesPermission = (name: string) => {
    const info = permissionInfo(name)
    return [info.name, info.description].some((text) => text.toLowerCase().includes(query))
  }
  const matchGroup = (g: Group) =>
    !query ||
    [g.name, g.category, ...(g.aliases ?? [])].some((n) => n?.toLowerCase().includes(query)) ||
    (section === 'permission' && matchesPermission(g.name))
  const groups =
    section === 'apps'
      ? []
      : stats[section].filter((g) => byCategory(g) && (matchGroup(g) || g.apps.some(matches)))
  const bucket = section === 'sdk' && !query ? stats.categories.find((c) => c.name === category) : undefined
  const group = groups.find((g) => g.id === selected) ?? groups[0]
  const members = group && matchGroup(group) ? group.apps : (group?.apps.filter(matches) ?? [])
  // Keep the global denominator but scope ownership, icons and evidence to the visible apps.
  const originApp = origin && group?.id === selected ? members.find((a) => a.id === origin) : undefined
  const scoped = group && { ...group, apps: originApp ? [originApp] : members }
  const explanation = scoped && section !== 'apps' ? explain(section, scoped, details) : undefined
  const apps = rows.filter((a) => (!failed || a.error) && matches(a))
  const focus =
    section === 'apps' ? (apps.find((a) => a.id === app) ?? apps[0]) : members.find((a) => a.id === app)
  const detail = focus?.data
  const evidence = detail && packExamples(detail)
  const needsEvidence =
    detail &&
    ((detail.pack.length > 0 && !detail.packConfidence) ||
      (['pack', 'security'] as const).some((kind) =>
        detail[kind].some((name) => !detail.detectionNotes?.get(kind + ':' + name)?.length)
      ))
  const [width, setWidth] = useState(0)
  const lines = useMemo(() => tagLines(detail, quick, width), [detail, quick, width])
  function navigate(to: Section, name = '', failures = false) {
    setOrigin('')
    setSection(to)
    filterCategory('')
    setFilter('')
    select(name)
    pick('')
    errorsOnly(failures)
  }
  function item(a: Row) {
    const confidence = section === 'pack' && group ? a.data?.packConfidence?.[group.id] : undefined
    const result =
      section === 'pack'
        ? confidence === '较高'
          ? '置信度较高'
          : confidence === '疑似'
            ? '疑似'
            : '待复核'
        : a.data?.sdk.length + ' SDK'
    return (
      <button
        className="stat-package"
        key={a.id}
        title={a.id}
        aria-pressed={a.id === focus?.id}
        onClick={() => pick(a.id)}
      >
        <AppIcon app={a} />
        <span>
          <strong>{appLabel(a)}</strong>
          {appLabel(a) !== a.id && <small>{a.id}</small>}
        </span>
        <small>{a.error ? '失败' : a.data?.partial ? '部分结果' : result}</small>
        <ChevronRight size={14} />
      </button>
    )
  }
  function groupSymbol(g: Group) {
    if (section === 'apps') return null
    return <FeatureIcon kind={section} name={g.name} icon={icons.get(groupIconName(section, g) ?? '')} />
  }
  const failures = rows.length - stats.total
  return (
    <>
      <div className="stat-counts">
        <button onClick={() => navigate('apps')}>
          已解析 <b>{stats.total}</b>
        </button>
        {section === 'pack' ? (
          <>
            <span>
              疑似加固 <b>{stats.hardening.apps}</b>
            </span>
            <span>
              覆盖率 <b>{stats.total ? stats.hardening.percent + '%' : '—'}</b>
            </span>
            <span>
              加固厂商 <b>{stats.hardening.vendors}</b>
            </span>
          </>
        ) : (
          <>
            <button onClick={() => navigate('sdk')}>
              SDK <b>{stats.sdk.length}</b>
            </button>
            <button onClick={() => navigate('native')}>
              原生库 <b>{stats.native.length}</b>
            </button>
          </>
        )}
        <button
          disabled={!failures}
          className={failures ? 'danger' : ''}
          onClick={() => navigate('apps', '', true)}
        >
          失败 {failures}
        </button>
        {!!stats.partial && (
          <span className="stat-warning" title="部分分包或特征未完整读取，仍计入已解析应用">
            部分结果 {stats.partial}
          </span>
        )}
      </div>
      <div className="stat-tabs">
        {tabs.filter(visible).map((k) => (
          <button key={k} aria-pressed={k === section} onClick={() => navigate(k)}>
            {sections[k]}
          </button>
        ))}
      </div>
      <div className="stat-panes" data-section={section}>
        <section>
          <div className="stat-filters">
            {section === 'sdk' && (
              <select
                aria-label="SDK 分类"
                value={category}
                onChange={(e) => {
                  filterCategory(e.target.value)
                  select('')
                  pick('')
                }}
              >
                <option value="">全部分类</option>
                <option value="-base">隐藏 Android 基础库</option>
                {stats.categories.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name} ({c.sdks.length})
                  </option>
                ))}
              </select>
            )}
            <label className="stat-search">
              <Search size={15} />
              <input
                type="search"
                placeholder={
                  section === 'apps'
                    ? '搜索应用名或包名'
                    : section === 'permission'
                      ? '搜索权限名、中文用途或应用'
                      : section === 'pack'
                        ? '搜索厂商、加固规则、应用名或包名'
                        : '搜索名称、应用名或包名'
                }
                value={filter}
                onChange={(e) => {
                  setOrigin('')
                  setFilter(e.target.value)
                  pick('')
                  select('')
                }}
              />
            </label>
          </div>
          {section === 'apps' ? (
            <div className="stat-columns">
              <span>{apps.length} 个应用</span>
              <label>
                <input type="checkbox" checked={failed} onChange={(e) => errorsOnly(e.target.checked)} />
                仅失败
              </label>
            </div>
          ) : (
            <div className="stat-columns">
              <span>
                {bucket
                  ? bucket.sdks.length +
                    ' 个 SDK · 覆盖 ' +
                    bucket.apps.length +
                    ' 个应用 · ' +
                    bucket.percent +
                    '%'
                  : (section === 'pack' ? '厂商分组' : sections[section]) + ' · ' + groups.length}
              </span>
              <span>应用数　 覆盖率</span>
            </div>
          )}
          <VirtualList
            key={JSON.stringify([section, category, filter, failed])}
            label={sections[section] + '结果'}
            className="stat-list"
            count={section === 'apps' ? apps.length : groups.length}
            rowHeight={section === 'apps' ? 62 : 54}
            revealIndex={selected ? groups.findIndex((g) => g.id === selected) : -1}
            empty={
              <p>
                {query
                  ? '没有匹配结果'
                  : section === 'pack'
                    ? stats.total
                      ? '未发现加固特征'
                      : '暂无已解析应用'
                    : '暂无记录'}
              </p>
            }
          >
            {(index) => {
              if (section === 'apps') return item(apps[index])
              const g = groups[index]
              return (
                <button
                  className="stat-group"
                  key={g.id}
                  aria-pressed={group === g}
                  onClick={() => {
                    setOrigin('')
                    select(g.id)
                    pick('')
                  }}
                >
                  {groupSymbol(g)}
                  <span>
                    <span className="stat-name">
                      <strong title={g.name}>{g.name}</strong>
                      {g.category && <em aria-hidden="true">{g.category}</em>}
                    </span>
                    <i>
                      <i style={{ width: g.percent + '%' }} />
                    </i>
                  </span>
                  <b>{g.apps.length}</b>
                  <small>{g.percent}%</small>
                </button>
              )
            }}
          </VirtualList>
        </section>
        {focus && (
          <VirtualList
            key={focus.id}
            className="stat-detail stat-tags"
            label="应用识别详情"
            count={lines.length}
            onWidthChange={setWidth}
            rowHeight={31}
            header={
              <>
                {section !== 'apps' && (
                  <button className="stat-link" onClick={() => pick('')}>
                    ‹ 返回使用列表
                  </button>
                )}
                <div className="stat-app-heading">
                  <AppIcon app={focus} size={38} />
                  <div>
                    <h3>{appLabel(focus)}</h3>
                    <p>
                      {focus.id} · {focus.system ? '系统应用' : '用户应用'}{' '}
                      {focus.version || focus.data?.version}
                    </p>
                  </div>
                </div>
                {focus.data && (
                  <p>
                    识别出 {focus.data.sdk.length} 个 SDK、{focus.data.native.length} 个原生库，声明{' '}
                    {focus.data.permission.length} 项权限。点击下方标签可查看对应说明及使用名单。
                  </p>
                )}
                {detail && !detail.pack.length && <p>未发现加固特征</p>}
                {!!evidence?.length && (
                  <details className="stat-evidence" open={section === 'pack'}>
                    <summary>加固证据 · {detail?.pack.length} 条规则</summary>
                    {evidence.map((note) => (
                      <p key={note}>{note}</p>
                    ))}
                  </details>
                )}
                {focus.error && <p className="danger">{focus.error}</p>}
                {focus.data?.partial && <p className="danger">仅部分分包或特征可用</p>}
                <div className="stat-actions">
                  <button className="stat-btn" onClick={() => open?.(focus.id)} disabled={!open}>
                    <PackageSearch size={15} />
                    查看 APK 详情
                  </button>
                  <button
                    className="stat-btn"
                    onClick={() => reanalyze?.(focus.id)}
                    disabled={!reanalyze}
                    title={
                      quick ? '重新读取此应用的清单与原生库目录' : '重新读取此应用的主包和分包，补齐命中示例'
                    }
                  >
                    <RefreshCw size={14} />
                    重新分析此应用
                  </button>
                </div>
                {needsEvidence && (
                  <p className="stat-warning">缓存中的证据或置信度不完整，可重新分析补齐。</p>
                )}
              </>
            }
          >
            {(i) => {
              const { kind, tags, total } = lines[i]
              if (!tags.length)
                return (
                  <b key={kind}>
                    {dimensions[kind]} · {total}
                  </b>
                )
              return (
                <div
                  className="stat-tag-line"
                  key={kind + ':' + (kind === 'pack' ? tags[0].name : tags[0].id)}
                >
                  {tags.map(({ name, id, category }) => (
                    <button
                      className="stat-tag"
                      key={kind === 'pack' ? name : id}
                      title={category ? name + ' · ' + category : name}
                      onClick={() => {
                        navigate(kind, id)
                        if (kind === 'native' || kind === 'security' || kind === 'pack') setOrigin(focus.id)
                      }}
                    >
                      <FeatureIcon
                        kind={kind}
                        name={name}
                        icon={
                          kind === 'sdk' || kind === 'native'
                            ? icons.get(detail?.iconNames[kind].get(id) ?? '')
                            : undefined
                        }
                      />
                      <span>{name}</span>
                    </button>
                  ))}
                </div>
              )
            }}
          </VirtualList>
        )}
        {group && (
          <VirtualList
            key={JSON.stringify([section, group.id, query, origin])}
            className="stat-detail"
            label="使用此项的应用"
            hidden={!!focus}
            count={members.length}
            rowHeight={60}
            header={
              <>
                <h3 className="stat-group-heading">
                  {scoped && groupSymbol(scoped)}
                  {group.name}
                </h3>
                {originApp && (
                  <p>
                    当前说明仅对应 {appLabel(originApp)}　
                    <button className="stat-link" onClick={() => setOrigin('')}>
                      查看全部说明
                    </button>
                  </p>
                )}
                {explanation && (
                  <ExplanationPanel
                    name={group.name}
                    info={explanation}
                    addRule={(name) => {
                      select(group.id)
                      addRule(name)
                    }}
                  />
                )}
                <p>
                  {group.apps.length} 个应用 · 覆盖率 {group.percent}%
                </p>
                {members.length !== group.apps.length && <p>搜索匹配 {members.length} 个应用</p>}
              </>
            }
          >
            {(index) => item(members[index])}
          </VirtualList>
        )}
        {!focus && !group && (
          <section className="stat-detail">
            <p>
              {section === 'pack' && !query && stats.total
                ? quick
                  ? '快速扫描只检查原生库路径。可切换到完整扫描，检查其他文件和 DEX 字符串。'
                  : '未命中现有规则，仍可能使用了其他加固方案。'
                : '在左侧选择一项查看详情'}
            </p>
          </section>
        )}
      </div>
      <footer>
        {quick
          ? '快速扫描仅按原生库路径识别加固，未检查 DEX 和安全特征。'
          : '完整扫描包含 DEX、加固和安全特征。'}
        覆盖率按已解析的 {stats.total} 个应用去重计算。
        {section === 'pack' ? '未命中不代表未加固。' : '静态命中不代表实际调用。'}
      </footer>
    </>
  )
}
