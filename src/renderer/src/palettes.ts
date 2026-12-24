import type { CSSProperties } from 'react'
import type { Palette } from '../../shared/settings'

export const palettes = {
  blue: { label: '经典蓝', light: '#3066ea', dark: '#83adff' },
  green: { label: '翡翠绿', light: '#07845e', dark: '#54d6a7' },
  purple: { label: '星云紫', light: '#7952d9', dark: '#b69aff' },
  orange: { label: '活力橙', light: '#c45812', dark: '#ffab70' },
  cyan: { label: '湖水青', light: '#087f8c', dark: '#51cedb' }
} satisfies Record<Palette, { label: string; light: string; dark: string }>

export function paletteProps(id: Palette, theme: 'light' | 'dark') {
  const colors = palettes[id]
  return {
    'data-theme': theme,
    'data-palette': id,
    style: { '--palette-color': colors[theme], '--palette-base': colors.light } as CSSProperties
  }
}
