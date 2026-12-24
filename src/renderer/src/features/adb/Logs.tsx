import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowDownToLine,
  Copy,
  Download,
  Pause,
  Play,
  Trash2,
  WrapText,
  Ellipsis,
  ChevronUp,
  ChevronDown,
  Regex,
  Highlighter,
  Bookmark,
  FilterX,
  TriangleAlert,
  Boxes,
  X,
  Scan,
  ChevronsUp,
  ChevronsDown
} from 'lucide-react'
import dateFormat from 'licia/dateFormat'
import { Target, Filter, useAdbTheme, useDevice, useRead } from './common'
import { Menu, at, type Popup } from '../../components/widgets'
import { iconUrl } from './iconUrl'
import {
  marker,
  defaults,
  incidents,
  keywords,
  query,
  type LogFilter,
  type LogRow,
  type Incident
} from './log'
import { LogList, type Item, type Jump } from './LogList'
import { AppPicker } from './AppPicker'
import { LogLibrary, logView, type LogView } from './useLogLibrary'
import { LogTime, LogSettings, LogDetail, Presets } from './LogDialogs'
import { useLogStream } from './useLogStream'
import { useDormant } from '../useDormant'
import { useLogRegex } from './useLogRegex'

type Modal = 'time' | 'apps' | 'settings' | 'presets' | LogRow[]
const all = { exactPkg: false, pkg: '', label: '', user: '', pid: '', follow: false }
export function Logs() {
  const s = useDevice()
  const library = useContext(LogLibrary)!
  const { file, starred, starView } = library
  const { link } = useContext(Target)
  const [liveView] = useState(logView)
  const [paused, pause] = useState(false)
  const local = !s.serial || !!file || starred
  const stream = useLogStream(s, paused || local)
  useLayoutEffect(() => {
    if (link) {
      library.reset()
      pause(false)
    }
  }, [link])
  return (
    <LogViewer
      key={starred ? 'favorites' : file ? 'file-' + file.key : 'live'}
      s={s}
      stream={stream}
      paused={paused}
      pause={pause}
      view={starred ? starView : (file?.view ?? liveView)}
      local={local}
    />
  )
}

function LogViewer({
  s,
  stream,
  paused,
  pause,
  view,
  local
}: {
  s: ReturnType<typeof useDevice>
  stream: ReturnType<typeof useLogStream>
  paused: boolean
  pause: (p: boolean) => void
  view: LogView
  local: boolean
}) {
  const theme = useAdbTheme()
  const { link } = useContext(Target)
  const library = useContext(LogLibrary)!
  const [chosen, setChosen] = useState(view.icon)
  const [f, set] = useState(view.filter)
  const [wrap, setWrap] = useState(() => localStorage.getItem('adb.log.wrap') !== 'false')
  const [compact, setCompact] = useState(view.compact)
  const [following, follow] = useState(view.following)
  const [popup, menu] = useState<Popup>()
  const [modal, show] = useState<Modal>()
  const [target, jump] = useState<Jump | null>(null)
  const [toggled, toggleStack] = useState(view.toggled)
  useLayoutEffect(() => {
    view.compact = compact
    view.icon = chosen
    view.filter = f
    view.following = following
    view.toggled = toggled
  }, [view, compact, chosen, f, following, toggled])
  const { file, starred, favorites, marks } = library
  const input = useRef<HTMLInputElement>(null)
  const { rows: live, clear, streamError, gap, ended, restart } = stream
  const rows = starred ? favorites : (file?.rows ?? live)
  const foreground = useRead('logForeground', '', 2000, local || !f.follow || paused)
  const front = foreground.data
  const effective = useMemo(
    () => (f.follow ? { ...f, pkg: front?.pkg || '', user: front?.user || '' } : f),
    [f, front]
  )
  const rules = useMemo(() => query(effective), [effective])
  const pattern = f.regex ? rules.term : ''
  const colors = useMemo(() => keywords(f.colors).slice(0, 32), [f.colors])
  const dormant = useDormant(s.active)
  const { hits, error } = useLogRegex(
    dormant ? '' : pattern,
    rows,
    starred ? favorites : file,
    dormant || rules.term || !colors.length ? '' : JSON.stringify(colors)
  )
  const words = useMemo(
    () => (rules.term && !f.regex ? [rules.term, ...colors] : colors),
    [rules.term, f.regex, colors]
  )
  const events = useMemo(() => (file && !starred ? file.events : incidents(rows)), [file, starred, rows])
  const byId = useMemo(() => {
    const map = new Map<number, Incident>()
    for (const event of events) for (const row of event.rows) map.set(row.id, event)
    return map
  }, [events])
  const visible = useMemo(() => {
    if (f.follow && (!effective.user || !effective.pkg)) return []
    if (!f.events && rules.unfiltered) return rows
    return rows.filter(
      (r) =>
        (!f.events || byId.has(r.id)) &&
        (!pattern || hits.has(r.id)) &&
        rules.accept(r, byId.get(r.id)?.target)
    )
  }, [rows, rules, hits, pattern, byId, effective, f.events, f.follow])
  const items = useMemo(() => {
    const out: Item[] = []
    const folded = new Set<Incident>()
    for (const row of visible) {
      const event = byId.get(row.id)
      if (event && folded.has(event)) continue
      // Search opens matching stacks by default. A manual toggle reverses that choice.
      const fold = !!event && event.rows[0] === row && toggled.has(row.id) === !!rules.term
      if (fold && event) folded.add(event)
      out.push({ row, event, folded: fold })
    }
    return out
  }, [visible, byId, toggled, rules.term])
  const alerts = useMemo(() => {
    const seen = new Set<Incident>()
    return items.filter((item) => {
      if (!item.event || seen.has(item.event)) return false
      seen.add(item.event)
      return true
    })
  }, [items])
  const matches = useMemo(() => {
    if (rules.term || !colors.length) return items
    const keys = colors.map((w) => w.toLowerCase())
    const packages = new Map<string, boolean>()
    return visible
      .filter((row) => {
        if (hits.has(row.id)) return true
        if (!row.pkg) return false
        const name = row.pkg
        if (!packages.has(name))
          packages.set(
            name,
            keys.some((k) => name.toLowerCase().includes(k))
          )
        return packages.get(name)
      })
      .map((row) => ({ row, event: byId.get(row.id) }))
  }, [items, colors, rules.term, visible, byId, hits])
  function bottom() {
    jump(null)
    follow(true)
  }
  function apply(next: LogFilter) {
    set(local && next.follow ? { ...next, ...all } : next)
    show(undefined)
    bottom()
    toggleStack(new Set())
  }
  function patch(part: Partial<LogFilter>) {
    apply({ ...f, ...part })
  }
  function navigate(list: Item[], direction: number) {
    if (!list.length) return
    const from = list.findIndex((item) => item.row.id === target?.id)
    const i =
      from === -1 ? (direction === 1 ? 0 : list.length - 1) : (from + direction + list.length) % list.length
    const item = list[i]
    const head = item.event?.rows[0]
    if (list === matches && head && (head !== item.row || item.row.message.includes('\n'))) {
      toggleStack((old) => {
        const next = new Set(old)
        if (rules.term) next.delete(head.id)
        else next.add(head.id)
        return next
      })
    }
    follow(false)
    jump({ id: item.row.id })
  }
  // A link represents a new jump. Returning from a file or favorites should not replay it.
  const applied = useRef(view.link)
  useLayoutEffect(() => {
    if (local || !link || link === applied.current) return
    applied.current = view.link = link
    apply({
      ...defaults,
      pid: link.row ? String(link.row.pid) : '',
      pkg: link.pkg || '',
      user: link.pkg ? link.user : ''
    })
  }, [link, local, view])
  useEffect(() => {
    if (!s.active) {
      menu(undefined)
      show(undefined)
    }
  }, [s.active])
  const text = (list: LogRow[]) => list.map((r) => r.raw).join('\n')
  const save = (list: LogRow[]) =>
    s.perform(() =>
      window.desktop.saveText(text(list), 'logcat-' + dateFormat(new Date(), 'yyyymmddHHMMss') + '.txt')
    )
  const copy = (value: string) => s.perform(() => window.desktop.copyText(value))
  const detail = (item: Item) => show(item.event?.rows ?? [item.row])
  function wipe() {
    clear()
    bottom()
    toggleStack(new Set())
  }
  function context(e: MouseEvent, item: Item) {
    e.preventDefault()
    const r = item.row
    const selection = window.getSelection()
    const selected =
      selection?.anchorNode && e.currentTarget.contains(selection.anchorNode) ? selection.toString() : ''
    const exclude = (key: 'skipPkg' | 'skipTag', value: string) =>
      patch({ [key]: [...new Set([...f[key].split('\n').filter(Boolean), value])].join('\n') })
    const omit = (key: 'omitText' | 'omitPid', value: string) =>
      patch({ [key]: [...new Set([...keywords(f[key]), value])].join(', ') })
    menu({
      x: e.clientX,
      y: e.clientY,
      items: [
        { title: marks.has(marker(r)) ? '取消收藏' : '收藏这条日志', run: () => library.toggle(r) },
        { title: '日志详情', run: () => detail(item) },
        { title: '复制', run: () => copy(selected || r.message) },
        { title: '复制完整日志', run: () => copy(r.raw) },
        item.event ? { title: '复制完整异常', run: () => copy(text(item.event!.rows)) } : null,
        { title: '复制包名', disabled: !r.pkg, run: () => copy(r.pkg!) },
        { title: '复制标签', run: () => copy(r.tag) },
        { title: '复制 PID', run: () => copy(r.pid) },
        null,
        {
          title: '只看此应用',
          disabled: !r.pkg,
          run: () => patch({ ...all, pkg: r.pkg!, user: r.packageUser || '', exactPkg: true })
        },
        { title: '只看此标签', run: () => patch({ tag: r.tag, exactTag: true }) },
        { title: '只看此 PID', run: () => patch({ ...all, pid: r.pid }) },
        { title: '排除此应用', disabled: !r.pkg, run: () => exclude('skipPkg', r.pkg!) },
        { title: '排除此标签', run: () => exclude('skipTag', r.tag) },
        { title: '排除此 PID', run: () => omit('omitPid', r.pid) },
        ...(selected
          ? [
              { title: '排除选中文字', run: () => omit('omitText', selected) },
              {
                title: '高亮选中文字',
                run: () => patch({ colors: [f.colors, selected].filter(Boolean).join(',') })
              }
            ]
          : []),
        null,
        local ? null : { title: '清屏', run: wipe }
      ]
    })
  }
  const close = () => show(undefined)
  const warn =
    library.error ||
    error ||
    s.error ||
    (!local && (streamError || (f.follow && (foreground.error || (!front?.pkg && '等待前台应用')))))
  const index = matches.findIndex((item) => item.row.id === target?.id)
  const excludes = [f.omitPkg, f.omitPid, f.omitTag, f.omitText, f.skipPkg, f.skipTag].flatMap(
    keywords
  ).length
  return (
    <div className="device-panel device-logs" data-compact={compact}>
      <div className="device-toolbar log-tools">
        <div
          className="log-package"
          title={[f.follow ? '跟随前台' : f.label, effective.pkg].filter(Boolean).join(' · ')}
        >
          {f.follow ? (
            <Scan size={14} />
          ) : (
            f.user && (
              <img
                alt=""
                width={15}
                height={15}
                src={chosen?.key === f.user + ':' + f.pkg ? chosen.url : iconUrl({})}
              />
            )
          )}
          <input
            aria-label="包名"
            placeholder="包名"
            value={effective.pkg}
            onChange={(e) =>
              patch({ pkg: e.target.value, user: '', label: '', follow: false, exactPkg: false })
            }
          />
          {(f.pkg || f.follow) && (
            <button className="log-clear-app" title="清除应用过滤" onClick={() => patch(all)}>
              <X />
            </button>
          )}
          <button
            className="log-app"
            disabled={local}
            title="选择日志应用"
            aria-label="选择日志应用"
            aria-pressed={!!f.user || f.follow}
            onClick={() => show('apps')}
          >
            <Boxes />
            <ChevronDown />
          </button>
        </div>
        <Filter placeholder="PID" value={f.pid} set={(pid) => patch({ pid })} />
        <Filter placeholder="标签" value={f.tag} set={(tag) => patch({ tag, exactTag: false })} />
        <select aria-label="最低日志级别" value={f.level} onChange={(e) => patch({ level: e.target.value })}>
          {['VERBOSE', 'DEBUG', 'INFO', 'WARNING', 'ERROR', 'FATAL'].map((l) => (
            <option key={l} value={l[0]}>
              {l}
            </option>
          ))}
        </select>
        <span className="spacer" />
        <select
          aria-label="日志视图"
          value={compact ? 'compact' : 'standard'}
          onChange={(e) => setCompact(e.target.value === 'compact')}
        >
          <option value="standard">标准视图</option>
          <option value="compact">紧凑视图</option>
        </select>
        <button title="常用过滤" onClick={() => show('presets')}>
          <Bookmark />
        </button>
        <button title="重置过滤" onClick={() => apply(defaults)}>
          <FilterX />
        </button>
        <i />
        {!local && (
          <>
            {' '}
            <button title={paused ? '继续' : '暂停'} onClick={() => pause(!paused)}>
              {paused ? <Play /> : <Pause />}
            </button>
            <button title="清屏" onClick={wipe}>
              <Trash2 />
            </button>
          </>
        )}
        <button
          title="更多日志操作"
          onClick={(e) =>
            menu(
              at(
                e.currentTarget,
                [
                  { title: '保存筛选结果', disabled: !visible.length, run: () => save(visible) },
                  ...(local
                    ? []
                    : [
                        {
                          title: '重新启动',
                          run: () => {
                            restart()
                            bottom()
                            pause(false)
                          }
                        },
                        {
                          title: '重连',
                          run: () => {
                            pause(false)
                            s.refresh()
                          }
                        },
                        {
                          title: '清空设备日志',
                          disabled: s.busy,
                          run: async () => {
                            if (await s.run('clearLogs')) {
                              restart()
                              bottom()
                            }
                          }
                        }
                      ])
                ],
                'right'
              )
            )
          }
        >
          <Ellipsis />
        </button>
      </div>
      <div className="device-toolbar log-tools">
        <input
          className="log-search"
          type="search"
          aria-label="过滤"
          placeholder="过滤"
          title="过滤日志，支持 -tag:标签、-package:包名、-message:内容、-pid:进程号"
          value={f.q}
          onChange={(e) => patch({ q: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) navigate(matches, e.shiftKey ? -1 : 1)
          }}
        />
        <button title="正则表达式" aria-pressed={f.regex} onClick={() => patch({ regex: !f.regex })}>
          <Regex />
        </button>
        <button
          title="高亮与排除"
          aria-pressed={!!colors.length || !!excludes}
          onClick={() => show('settings')}
        >
          <Highlighter />
        </button>
        {index >= 0 && (
          <small>
            {index + 1}/{matches.length}
          </small>
        )}
        <button title="上一个匹配" disabled={!matches.length} onClick={() => navigate(matches, -1)}>
          <ChevronUp />
        </button>
        <button title="下一个匹配" disabled={!matches.length} onClick={() => navigate(matches, 1)}>
          <ChevronDown />
        </button>
        <i />
        <button
          className="log-alerts"
          title="只看异常"
          aria-label="只看异常"
          aria-pressed={f.events}
          onClick={() => patch({ events: !f.events })}
        >
          <TriangleAlert />
          异常 {alerts.length}
        </button>
        <button title="上一个异常" disabled={!alerts.length} onClick={() => navigate(alerts, -1)}>
          <ChevronsUp />
        </button>
        <button title="下一个异常" disabled={!alerts.length} onClick={() => navigate(alerts, 1)}>
          <ChevronsDown />
        </button>
        <i />
        <button
          title="自动换行"
          aria-pressed={wrap}
          onClick={() => {
            localStorage.setItem('adb.log.wrap', String(!wrap))
            setWrap(!wrap)
          }}
        >
          <WrapText />
        </button>
        <button title="滚动到底部" aria-pressed={following} onClick={bottom}>
          <ArrowDownToLine />
        </button>
        <button title="保存" disabled={!rows.length || s.busy} onClick={() => save(rows)}>
          <Download />
        </button>
        <button title="复制筛选结果" disabled={!visible.length} onClick={() => copy(text(visible))}>
          <Copy />
        </button>
      </div>
      <LogList
        key={starred ? 'favorites' : file ? 'file' : 'live'}
        anchor={view.anchor}
        marks={marks}
        items={items}
        active={s.active}
        compact={compact}
        wrap={wrap}
        theme={theme}
        hits={hits}
        words={words}
        target={target}
        following={following}
        follow={follow}
        toggle={(id) => {
          follow(false)
          jump({ id })
          toggleStack((old) => {
            const next = new Set(old)
            if (next.has(id)) next.delete(id)
            else next.add(id)
            return next
          })
        }}
        detail={detail}
        menu={context}
      />
      <div role="status" className="log-status">
        <span title={warn || file?.name || ''} className={warn ? 'error' : ''}>
          {(library.loading && '正在导入日志…') ||
            warn ||
            (starred
              ? '收藏日志'
              : file?.name ||
                (!s.serial ? '离线日志' : ended ? '日志流已断开' : paused ? '已暂停' : '实时日志'))}
        </span>
        {library.error && <button onClick={library.dismiss}>关闭</button>}
        <input
          hidden
          type="file"
          ref={input}
          accept=".txt,.log,.logcat,text/plain"
          onChange={(e) => {
            const chosen = e.target.files?.[0]
            e.target.value = ''
            if (chosen) library.open(chosen)
          }}
        />
        <button title="导入 UTF-8 日志文件" onClick={() => input.current?.click()}>
          导入日志
        </button>
        <button
          title={starred ? '退出收藏' : '查看收藏日志'}
          onClick={() => {
            library.setStarred(!starred)
          }}
        >
          {starred ? '退出收藏' : '收藏 ' + favorites.length}
        </button>
        {file && !starred && (
          <button
            onClick={() => {
              library.reset()
            }}
          >
            {s.serial ? '返回实时' : '关闭文件'}
          </button>
        )}
        <button title="日志时间范围" onClick={() => show('time')}>
          {f.since || f.until ? '时间已筛选' : '时间范围'}
        </button>
        {!following && <button onClick={bottom}>恢复跟随</button>}
        {!!excludes && <button onClick={() => show('settings')}>排除 {excludes} 项</button>}
        {!!colors.length && <button onClick={() => show('settings')}>高亮 {colors.length} 项</button>}
        <span className="spacer" />
        <span>
          {!local && gap && '部分日志可能缺失 · '}
          {visible.length} / {rows.length} 条
        </span>
      </div>
      {popup &&
        createPortal(<Menu popup={popup} close={() => menu(undefined)} />, document.querySelector('.shell')!)}
      {modal === 'apps' && (
        <AppPicker
          serial={s.serial}
          logs
          close={close}
          select={(v) => {
            if (typeof v === 'string') patch({ ...all, follow: v === 'follow' })
            else {
              if (v.image) setChosen({ key: v.user + ':' + v.pkg, url: v.image })
              patch({ ...all, pkg: v.pkg, user: v.user, label: v.label || v.pkg })
            }
          }}
        />
      )}
      {modal === 'time' && <LogTime filter={f} apply={apply} close={close} />}
      {modal === 'settings' && <LogSettings filter={f} apply={apply} close={close} />}
      {modal === 'presets' && <Presets filter={f} apply={apply} close={close} />}
      {Array.isArray(modal) && (
        <LogDetail rows={modal} serial={local ? '' : s.serial} copy={copy} label={f.label} close={close} />
      )}
    </div>
  )
}
