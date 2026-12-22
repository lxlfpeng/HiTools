import type Vditor from 'vditor'
import 'vditor/dist/index.css'
import DOMPurify from 'dompurify'

export const modes = { sv: '分屏预览', ir: '即时渲染', wysiwyg: '所见即所得' } as const
export type Mode = keyof typeof modes
export function showOutline(editor: Vditor, open: boolean) {
  const v = editor.vditor
  v.outline.toggle(v, open, false)
}

export function switchMode(editor: Vditor, mode: Mode) {
  // Vditor exposes mode switching through its own menu actions.
  editor.vditor.toolbar?.element
    ?.querySelector<HTMLButtonElement>('button[data-mode="' + mode + '"]')
    ?.click()
}
function cleanPreview(html: string) {
  const fragment = DOMPurify.sanitize(html, {
    RETURN_DOM: true,
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['style', 'form', 'audio', 'video', 'object', 'embed'],
    FORBID_ATTR: ['style', 'srcset']
  })
  if (!fragment) return ''
  fragment.querySelectorAll('img').forEach((img) => {
    const src = img.getAttribute('src')
    if (src && !src.startsWith('data:')) {
      img.removeAttribute('src')
      img.dataset.localImage = src
      img.title = src
    }
  })
  fragment.querySelectorAll('.language-plantuml').forEach((el) => el.classList.remove('language-plantuml'))
  return fragment.innerHTML
}

function loadScript(src: string, id: string) {
  return new Promise<void>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = src
    script.id = id
    script.onload = () => resolve()
    script.onerror = () => reject(Error('无法加载 Markdown 编辑器资源'))
    document.head.append(script)
  })
}
function copyMenu(code: HTMLElement, menu: HTMLElement) {
  const button = menu.querySelector('span')!
  button.removeAttribute('data-click')
  button.removeAttribute('data-mouseover')
  button.addEventListener('mouseover', () => button.setAttribute('aria-label', '复制'))
  button.addEventListener('click', (event) => {
    event.stopPropagation()
    window.desktop.copyText(code.textContent.replace(/\n$/, '')).then(
      () => button.setAttribute('aria-label', '已复制'),
      () => button.setAttribute('aria-label', '复制失败')
    )
  })
}
// Rich modes render image elements directly. Set a fallback before they enter
// the live document so Chromium never resolves ./assets against the app itself.
// The original src stays available to Vditor's Markdown serializer.
function prepareImages(editor: Vditor) {
  const lute = editor.vditor.lute
  for (const key of ['Md2VditorDOM', 'Md2VditorIRDOM', 'SpinVditorDOM', 'SpinVditorIRDOM'] as const) {
    const render = lute[key].bind(lute)
    lute[key] = (value: string) => {
      const html = render(value)
      if (!html.includes('<img')) return html
      const template = document.createElement('template')
      template.innerHTML = html
      template.content.querySelectorAll('img[src]').forEach((img) => {
        const src = img.getAttribute('src')!
        if (src.startsWith('data:')) return
        img.setAttribute('srcset', 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs= 1x')
      })
      return template.innerHTML
    }
  }
}

export async function mountEditor(host: HTMLElement, change: () => void, ready: (editor: Vditor) => void) {
  const cdn = new URL('./vditor', document.baseURI).href
  // Load the icon sprite as a local script, avoiding Vditor’s synchronous XHR and inline script.
  await Promise.all([
    loadScript(cdn + '/dist/js/icons/ant.js', 'vditorIconScript'),
    loadScript(cdn + '/dist/index.js', 'md-runtime')
  ])
  const Runtime: typeof Vditor = Reflect.get(window, 'Vditor')
  if (!host.isConnected) return
  const editor = new Runtime(host, {
    mode: 'sv',
    height: '100%',
    width: '100%',
    lang: 'zh_CN',
    cdn,
    cache: { enable: false },
    link: { isOpen: false },
    image: { isPreview: false },
    placeholder: '输入 Markdown，或直接粘贴网页、AI 回答和截图',
    toolbar: [
      'headings',
      'bold',
      'italic',
      'strike',
      'link',
      '|',
      'list',
      'ordered-list',
      'check',
      'quote',
      'line',
      '|',
      'code',
      'inline-code',
      'table',
      '|',
      'undo',
      'redo',
      'edit-mode'
    ],
    preview: {
      hljs: { renderMenu: copyMenu },
      mode: 'both',
      delay: 100,
      actions: [],
      render: { media: { enable: false } },
      markdown: { sanitize: true },
      transform: cleanPreview
    },
    outline: { enable: false, position: 'right' },
    input: change,
    after: () => {
      prepareImages(editor)
      ready(editor)
    }
  })
}

export function watchTheme(host: HTMLElement, editor: Vditor) {
  const shell = host.closest<HTMLElement>('.shell')!
  const apply = () => {
    const dark = shell.dataset.theme === 'dark'
    editor.setTheme(dark ? 'dark' : 'classic', dark ? 'dark' : 'light', dark ? 'github-dark' : 'github')
  }
  const observer = new MutationObserver(apply)
  observer.observe(shell, { attributes: true, attributeFilter: ['data-theme'] })
  apply()
  return () => observer.disconnect()
}

export function watchImages(host: HTMLElement, resolve: (src: string) => Promise<string | undefined>) {
  const done = new WeakMap<HTMLImageElement, string>()
  const observer = new MutationObserver(() => {
    for (const img of host.querySelectorAll<HTMLImageElement>('img[data-local-image],img[src]')) {
      const src = img.dataset.localImage || img.getAttribute('src')
      if (!src || /^(?:[a-z][\w+.-]*:|\/)/i.test(src) || done.get(img) === src) continue
      done.set(img, src)
      let path: string
      try {
        path = decodeURIComponent(src)
      } catch {
        continue
      }
      void resolve(path).then((data) => {
        // Leave the editor’s src untouched: only the relative URL belongs in Markdown.
        if (img.isConnected && done.get(img) === src && data) img.srcset = data + ' 1x'
      })
    }
  })
  observer.observe(host, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] })
  return () => observer.disconnect()
}
