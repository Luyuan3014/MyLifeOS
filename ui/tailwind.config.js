const defaultColors = require('tailwindcss/colors')

const palette = [
  'halo', 'hand', 'flare', 'ash', 'pewter', 'bone', 'glow', 'warn', 'lead',
  'lapis', 'navy', 'abyss', 'midnight',
  'surface-1', 'surface-2', 'surface-3', 'line-1', 'line-2', 'line-3',
  'ink-1', 'ink-2', 'ink-3', 'ground', 'field', 'rim', 'ok', 'err',
  'health', 'money', 'freedom', 'creative', 'relationships', 'rhythms',
  'series-1', 'series-2', 'series-3', 'series-4', 'series-5', 'series-6', 'series-7', 'series-8',
]
const hsl = name => `hsl(var(--${name}) / <alpha-value>)`

module.exports = {
  darkMode: 'class',
  content: ['./index.html', './*.tsx', './pulse/*.tsx'],
  theme: {extend: {
    colors: {
      ...Object.fromEntries(palette.map(key => [key, `var(--${key})`])),
      slate: {...defaultColors.slate, DEFAULT: 'var(--slate)'},
      background: hsl('background'), foreground: hsl('foreground'),
      card: hsl('card'), 'card-foreground': hsl('card-foreground'),
      popover: hsl('popover'), 'popover-foreground': hsl('popover-foreground'),
      primary: hsl('primary'), 'primary-foreground': hsl('primary-foreground'),
      secondary: hsl('secondary'), 'secondary-foreground': hsl('secondary-foreground'),
      muted: hsl('muted'), 'muted-foreground': hsl('muted-foreground'),
      accent: hsl('accent'), 'accent-foreground': hsl('accent-foreground'),
      destructive: hsl('destructive'), 'destructive-foreground': hsl('destructive-foreground'),
      border: hsl('border'), input: hsl('input'), ring: hsl('ring'),
      'chart-1': hsl('chart-1'), 'chart-2': hsl('chart-2'), 'chart-3': hsl('chart-3'), 'chart-4': hsl('chart-4'), 'chart-5': hsl('chart-5'),
    },
    fontFamily: {sans: ['var(--jura)'], mono: ['var(--mono)']},
  }},
}
