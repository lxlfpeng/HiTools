import { useState } from 'react'
import { Boxes, FileBox, FileQuestionMark, ShieldCheck } from 'lucide-react'
import type { Dimension } from './model'
import { permissionIcon, type RuleIcon } from './icons'

const defaults = { pack: ShieldCheck, unknown: FileQuestionMark, native: FileBox, sdk: Boxes }

export function FeatureIcon({ kind, name, icon }: { kind: Dimension; name: string; icon?: RuleIcon }) {
  const [broken, setBroken] = useState<RuleIcon>()
  if (icon && icon !== broken)
    return (
      <img
        alt=""
        draggable={false}
        className={icon.monochrome ? 'stat-symbol mono' : 'stat-symbol'}
        src={icon.src}
        onError={() => setBroken(icon)}
      />
    )
  if (kind === 'security') return null
  const Glyph = kind === 'permission' ? permissionIcon(name) : defaults[kind]
  return <Glyph aria-hidden="true" className="stat-symbol" strokeWidth={1.7} />
}
