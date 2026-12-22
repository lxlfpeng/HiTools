import { defineConfig } from 'electron-vite'
import { viteStaticCopy } from 'vite-plugin-static-copy'
import react from '@vitejs/plugin-react'

// Vditor 3.11.3 ships a UMD build with inline handlers and an executable chart
// parser. Use the same local, CSP-compatible build in dev and packaged apps.
function desktopVditor(source: string) {
  const result = source
    .replace(/return Function\([^\n]+/, 'return JSON.parse(text);')
    .replace('securityLevel: "loose"', 'securityLevel: "strict"')
    .replaceAll('onmouseover=', 'data-mouseover=')
    .replaceAll('onclick=', 'data-click=')
  if (result.includes('return Function(') || !result.includes('securityLevel: "strict"'))
    throw Error('请检查 Vditor 图表解析配置')
  return result
}
const assets = { dest: '.', rename: { stripBase: 1 } }
export default defineConfig({
  main: {},
  preload: {},
  renderer: {
    plugins: [
      react(),
      viteStaticCopy({
        targets: [
          { ...assets, src: '../../node_modules/vditor/dist/{js,css,images}/**/*' },
          { ...assets, src: '../../node_modules/vditor/dist/index.js', transform: desktopVditor }
        ]
      })
    ]
  }
})
