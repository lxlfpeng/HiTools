import { join } from 'node:path'
import { writeFile } from 'node:fs/promises'

export async function drop(profile, win, names) {
  const paths = names.map((n) => join(profile, n))
  for (const path of paths) await writeFile(path, 'mock')
  await win.evaluate(() => {
    const input = document.createElement('input')
    input.id = 'drop-files'
    input.type = 'file'
    input.multiple = true
    document.body.appendChild(input)
  })
  await win.locator('#drop-files').setInputFiles(paths)
  await win.evaluate(() => {
    const input = document.querySelector('#drop-files')
    const dataTransfer = new DataTransfer()
    for (const file of input.files) dataTransfer.items.add(file)
    for (const name of ['dragover', 'drop'])
      document
        .querySelector('.cast-view video')
        .dispatchEvent(new DragEvent(name, { dataTransfer, bubbles: true, cancelable: true }))
    input.remove()
  })
}
