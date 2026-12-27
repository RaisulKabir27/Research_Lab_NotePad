import { db } from './db'
import { DEFAULT_PRESETS, type Preset } from './prompts'
import { save } from './saveStatus'
import { createStore, useStore } from './store'
import type { AiTarget, NotePaper, SpaceSide } from './types'

export type DrawTool = 'pen' | 'highlighter' | 'line' | 'arrow' | 'rect' | 'ellipse' | 'text'
export interface ToolStyle {
  color: string
  width: number
  opacity: number
}

export interface Settings {
  theme: 'system' | 'light' | 'dark'
  /** Off: the pencil writes and a finger scrolls. On: one finger writes and two fingers scroll. */
  fingerDraws: boolean
  railSide: 'left' | 'right'
  styles: Record<DrawTool, ToolStyle>
  customColors: string[]
  eraser: { mode: 'whole' | 'part'; size: number }
  aiTarget: AiTarget
  presets: Preset[]
  presetsUpdatedAt: number
  defaultPreset: string
  notePaper: NotePaper
  /** Writing space for papers opened for the first time, and its width as a share of the page. */
  defaultSpace: SpaceSide
  marginWidth: number
  lastBackupAt: number | null
  changesSinceBackup: boolean
  backupReminderDays: number
  installHintHidden: boolean
  coachSeen: boolean
}

export const COLORS = [
  { name: 'Red', hex: '#d92d2d' },
  { name: 'Yellow', hex: '#f4c20d' },
  { name: 'Green', hex: '#1d9a50' },
  { name: 'Blue', hex: '#1f5fd6' },
  { name: 'Black', hex: '#1a1a1a' },
] as const

const style = (color: string, width: number, opacity = 1): ToolStyle => ({ color, width, opacity })

export const DEFAULT_SETTINGS: Settings = {
  theme: 'system',
  fingerDraws: false,
  railSide: 'left',
  styles: {
    pen: style('#1f5fd6', 1.6),
    highlighter: style('#f4c20d', 12, 0.5),
    line: style('#d92d2d', 1.6),
    arrow: style('#d92d2d', 1.6),
    rect: style('#d92d2d', 1.6),
    ellipse: style('#d92d2d', 1.6),
    text: style('#1a1a1a', 12),
  },
  customColors: [],
  eraser: { mode: 'whole', size: 14 },
  aiTarget: 'claude',
  presets: DEFAULT_PRESETS,
  presetsUpdatedAt: 0,
  defaultPreset: 'question',
  notePaper: 'ruled',
  defaultSpace: 'both',
  marginWidth: 0.5,
  lastBackupAt: null,
  changesSinceBackup: false,
  backupReminderDays: 14,
  installHintHidden: false,
  coachSeen: false,
}

export const settings = createStore<Settings>(DEFAULT_SETTINGS)
export const useSettings = () => useStore(settings)

export async function loadSettings(): Promise<void> {
  const row = await db.settings.get('settings')
  if (row) {
    const saved = row.value as Partial<Settings>
    settings.set({
      ...DEFAULT_SETTINGS,
      ...saved,
      styles: { ...DEFAULT_SETTINGS.styles, ...saved.styles },
    })
  }
}

export function updateSettings(next: Partial<Settings>): void {
  settings.set(next)
  void save(() => db.settings.put({ key: 'settings', value: settings.get() })).catch(() => undefined)
}

export function updateStyle(tool: DrawTool, next: Partial<ToolStyle>): void {
  const { styles } = settings.get()
  updateSettings({ styles: { ...styles, [tool]: { ...styles[tool], ...next } } })
}

/** Called after each edit so that the library can remind the reader to make a backup. */
export function noteChange(): void {
  if (!settings.get().changesSinceBackup) updateSettings({ changesSinceBackup: true })
}
