import { useLayoutEffect, useSyncExternalStore, type CSSProperties } from 'react'
import tokens from './tokens.json'
import normal from './fold.svg?raw'
import small from './fold-small.svg?raw'
import mono from './fold-mono.svg?raw'
import license from '@fontsource-variable/geist/LICENSE?raw'
import './base.css'

export type Accent = 'pine' | 'indigo'
export type Mode = 'light' | 'dark'
export type Font = 'A' | 'B'
export type Density = 'standard' | 'compact'
export type Appearance = { mode: Mode, accent: Accent }
export type DisplayOptions = { mode: Mode | 'system', accent: Accent, density: Density, font: Font }

export function readDisplayOptions(search: string): DisplayOptions {
  const params = new URLSearchParams(search)
  const mode = params.get('mode')
  return {
    mode: mode === 'dark' || mode === 'light' ? mode : 'system',
    accent: params.get('accent') === 'indigo' ? 'indigo' : 'pine',
    density: params.get('density') === 'compact' ? 'compact' : 'standard',
    font: params.get('font') === 'A' ? 'A' : 'B',
  }
}

const system = matchMedia('(prefers-color-scheme: dark)')
function subscribe(update: () => void) {
  system.addEventListener('change', update)
  return () => system.removeEventListener('change', update)
}
export function useSystemMode(): Mode {
  return useSyncExternalStore(subscribe, () => system.matches ? 'dark' : 'light')
}

function variables(values: Record<string, string>) {
  return Object.fromEntries(Object.entries(values).map(([key, value]) => ['--' + key, value]))
}

type ThemeTarget = 'library' | 'preview'
export function surface({ mode, accent }: Appearance, target: ThemeTarget = 'library'): CSSProperties {
  // Lab and App Preview retain their original font comparison, row metrics and contrast palette.
  const preview = target === 'preview' ? tokens.preview : undefined
  return { colorScheme: mode, ...variables({
    ...tokens.geometry, ...tokens[mode], ...tokens[accent][mode],
    ...(preview && { ...preview.geometry, cjk:preview.cjk }),
    ...(mode === 'light' ? preview?.light : accent === 'pine' ? preview?.darkPine : undefined),
  }) }
}

const parser = new DOMParser()
const parse = (svg: string) => parser.parseFromString(svg, 'image/svg+xml').documentElement
const artwork = { normal: parse(normal), small: parse(small), mono: parse(mono) }
function source({ mode, accent }: Appearance, variant: keyof typeof artwork) {
  const ink = tokens[accent][mode]
  const svg = artwork[variant].cloneNode(true) as SVGSVGElement
  svg.style.color = tokens[mode].foreground
  for (const role of ['brand', 'wave'] as const) {
    svg.querySelectorAll<SVGElement>('[data-ink="' + role + '"]').forEach(path => {
      path.style.fill = ink[role]
    })
  }
  return 'data:image/svg+xml,' + encodeURIComponent(svg.outerHTML)
}

export function usePageTheme({ mode, accent }: Appearance, font: Font, target: ThemeTarget = 'library') {
  useLayoutEffect(() => {
    const page = document.documentElement
    Object.assign(page.dataset, { mode, accent, font })
    page.style.colorScheme = mode
    for (const [key, value] of Object.entries(surface({ mode, accent },target))) {
      if (key.startsWith('--')) page.style.setProperty(key, value)
    }
    const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]')!
    icon.href = source({ mode, accent }, 'small')
  }, [mode, accent, font, target])
}

export function Mark({ appearance, size, variant = size <= 20 ? 'small' : 'normal' }: {
  appearance: Appearance, size: number, variant?: keyof typeof artwork
}) {
  return <img width={size} height={size} alt="" src={source(appearance, variant)} />
}

export function Wordmark({ appearance }: { appearance: Appearance }) {
  return <span className="wordmark flex items-center gap-2">
    <link rel="license" href={'data:text/plain;charset=utf-8,' + encodeURIComponent(license)} title="Geist · SIL OFL 1.1"/>
    <Mark appearance={appearance} size={30} />Foltide
  </span>
}
