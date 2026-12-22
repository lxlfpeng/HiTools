export const extensions = {
  HTML: ['html', 'htm'],
  XML: ['xml', 'svg', 'xsl', 'xsd'],
  SQL: ['sql'],
  CSS: ['css'],
  JavaScript: ['js', 'mjs', 'cjs'],
  YAML: ['yaml', 'yml']
}
export type Language = keyof typeof extensions
export const languages = Object.keys(extensions) as Language[]
export function fileLanguage(name: string) {
  return languages.find((lang) => extensions[lang].some((ext) => name.toLowerCase().endsWith('.' + ext)))
}
