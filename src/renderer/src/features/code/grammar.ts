import { json } from '@codemirror/lang-json'
import { html } from '@codemirror/lang-html'
import { xml } from '@codemirror/lang-xml'
import { sql } from '@codemirror/lang-sql'
import { css } from '@codemirror/lang-css'
import { javascript } from '@codemirror/lang-javascript'
import { yaml } from '@codemirror/lang-yaml'

export const grammar = {
  JSON: json(),
  HTML: html(),
  XML: xml(),
  SQL: sql(),
  CSS: css(),
  JavaScript: javascript(),
  YAML: yaml()
}
