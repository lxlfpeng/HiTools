import beautify from 'js-beautify'
import { format } from 'prettier/standalone'
import * as babel from 'prettier/plugins/babel'
import * as estree from 'prettier/plugins/estree'
import * as html from 'prettier/plugins/html'
import { formatDialect, sql } from 'sql-formatter'
import { parseAllDocuments } from 'yaml'
import { formatXml } from '../formatXml.ts'
import type { Language } from './languages.ts'

export function formatCode(language: Language, source: string, indent: number, uppercase = false) {
  if (!source.trim()) throw Error('请输入代码')
  switch (language) {
    case 'HTML':
    case 'JavaScript':
      // Parse before printing so ASI is respected, including inside HTML script elements.
      return format(source, {
        parser: language === 'HTML' ? 'html' : 'babel',
        plugins: [html, babel, estree],
        tabWidth: indent,
        singleQuote: true
      })
    case 'CSS':
      return beautify.css(source, { indent_size: indent })
    case 'SQL':
      return formatDialect(source, {
        dialect: {
          ...sql,
          tokenizerOptions: {
            ...sql.tokenizerOptions,
            identTypes: [...sql.tokenizerOptions.identTypes, '[]']
          }
        },
        tabWidth: indent,
        keywordCase: uppercase ? 'upper' : 'preserve',
        paramTypes: { named: [':', '@'] }
      })
    case 'XML': {
      const parts: string[] = []
      formatXml(source, (part) => parts.push(part), ' '.repeat(indent))
      return parts.join('')
    }
    case 'YAML': {
      // Keep scalars as source strings. Never resolve aliases or construct tagged objects.
      const docs = parseAllDocuments(source, { schema: 'failsafe' })
      if (!docs.length) return source
      return docs
        .map((doc) => {
          const error = doc.errors[0]
          if (error) {
            const pos = error.linePos?.[0]
            throw Error(
              'YAML 格式有误' +
                (pos ? '（第 ' + pos.line + ' 行，第 ' + pos.col + ' 列）' : '') +
                ' ' +
                error.message.split('\n')[0]
            )
          }
          return doc.toString({
            indent,
            lineWidth: 0,
            flowCollectionPadding: false,
            collectionStyle: source.includes('#') ? 'any' : 'block'
          })
        })
        .join('')
    }
  }
}
