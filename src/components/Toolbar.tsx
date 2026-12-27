import {
  ArrowUpRight,
  Circle,
  Crop,
  Eraser,
  Hand,
  Highlighter,
  Lasso,
  MousePointer2,
  PenLine,
  Plus,
  Redo2,
  Slash,
  Square,
  TextSelect,
  Type,
  Undo2,
} from 'lucide-react'
import { useEffect, useReducer, type ComponentType, type ReactNode } from 'react'
import type { AnnotStore } from '../lib/annotStore'
import type { Tool } from '../lib/pointer'
import { COLORS, updateSettings, updateStyle, useSettings, type DrawTool } from '../lib/settings'
import { IconButton, Popover, Segmented } from './ui'

const SHAPES: { tool: Tool & DrawTool; label: string; Icon: ComponentType }[] = [
  { tool: 'ellipse', label: 'Circle', Icon: Circle },
  { tool: 'rect', label: 'Rectangle', Icon: Square },
  { tool: 'arrow', label: 'Arrow', Icon: ArrowUpRight },
  { tool: 'line', label: 'Line', Icon: Slash },
]
const isShape = (t: Tool): t is 'ellipse' | 'rect' | 'arrow' | 'line' => SHAPES.some((s) => s.tool === t)
export const isDrawTool = (t: Tool): t is DrawTool => ['pen', 'highlighter', 'text'].includes(t) || isShape(t)

const WIDTHS: Record<DrawTool, number[]> = {
  pen: [0.8, 1.6, 3, 5],
  highlighter: [7, 12, 18, 26],
  line: [0.8, 1.6, 3, 5],
  arrow: [0.8, 1.6, 3, 5],
  rect: [0.8, 1.6, 3, 5],
  ellipse: [0.8, 1.6, 3, 5],
  text: [9, 12, 16, 22],
}

/** Re-render when marks change, for the undo and redo buttons. */
export function useStoreVersion(store: AnnotStore) {
  const [, bump] = useReducer((n: number) => n + 1, 0)
  useEffect(() => store.subscribe(bump), [store])
}

interface ToolbarProps {
  tool: Tool
  onTool: (t: Tool) => void
  store: AnnotStore
  onUndo: () => void
  onRedo: () => void
  vertical: boolean
  /** The crop workspace has no crop or text selection tools. */
  inSnippet?: boolean
  extra?: ReactNode
}

export function Toolbar({ tool, onTool, store, onUndo, onRedo, vertical, inSnippet, extra }: ToolbarProps) {
  useStoreVersion(store)
  const s = useSettings()
  const shape = SHAPES.find((x) => x.tool === tool) ?? SHAPES[0]!
  const place = vertical ? (s.railSide === 'left' ? 'right' : 'left') : 'above'
  const Shape = shape.Icon

  const btn = (t: Tool, label: string, Icon: ComponentType) => (
    <IconButton label={label} active={tool === t} data-tool-button={t} onClick={() => onTool(t)}>
      <Icon />
      {isDrawTool(t) && <i className="tool-ink" style={{ background: s.styles[t].color }} />}
    </IconButton>
  )

  return (
    <div
      className={`toolbar ${vertical ? 'toolbar-rail' : 'toolbar-bar'}`}
      role="toolbar"
      aria-label="Tools"
      data-ui
    >
      {btn('read', inSnippet ? 'Move around' : 'Read and scroll', Hand)}
      {!inSnippet && btn('words', 'Select text', TextSelect)}
      <span className="tool-gap" />
      {btn('pen', 'Pen', PenLine)}
      {btn('highlighter', 'Highlighter', Highlighter)}
      <Popover
        label="Shapes"
        place={place}
        button={({ toggle }) => (
          <IconButton
            label={`Shapes: ${shape.label}`}
            active={isShape(tool)}
            data-tool-button="shapes"
            onClick={() => {
              if (!isShape(tool)) onTool(shape.tool)
              toggle()
            }}
          >
            <Shape />
            <i className="tool-ink" style={{ background: s.styles[shape.tool].color }} />
          </IconButton>
        )}
      >
        {(close) => (
          <div className="shape-list">
            {SHAPES.map(({ tool: t, label, Icon }) => (
              <button
                key={t}
                type="button"
                className="shape-item"
                aria-pressed={tool === t}
                onClick={() => {
                  onTool(t)
                  close()
                }}
              >
                <Icon />
                {label}
              </button>
            ))}
          </div>
        )}
      </Popover>
      {btn('text', 'Type a note', Type)}
      <Popover
        label="Eraser"
        place={place}
        button={({ toggle }) => (
          <IconButton
            label="Eraser"
            active={tool === 'eraser'}
            data-tool-button="eraser"
            onClick={() => (tool === 'eraser' ? toggle() : onTool('eraser'))}
          >
            <Eraser />
          </IconButton>
        )}
      >
        {() => (
          <div className="pop-section">
            <Segmented
              label="Eraser removes"
              value={s.eraser.mode}
              options={[
                { value: 'whole', label: 'Whole mark' },
                { value: 'part', label: 'Only what it touches' },
              ]}
              onChange={(mode) => updateSettings({ eraser: { ...s.eraser, mode } })}
            />
            <label className="range">
              Size
              <input
                type="range"
                min={6}
                max={48}
                value={s.eraser.size}
                onChange={(e) => updateSettings({ eraser: { ...s.eraser, size: Number(e.target.value) } })}
              />
            </label>
          </div>
        )}
      </Popover>
      {btn('select', 'Move or change marks', MousePointer2)}
      {!inSnippet && (
        <>
          <span className="tool-gap" />
          <Popover
            label="Crop shape"
            place={place}
            button={({ toggle }) => (
              <IconButton
                label={tool === 'lasso' ? 'Crop around a shape' : 'Crop and ask'}
                className="tool-crop"
                active={tool === 'crop' || tool === 'lasso'}
                data-tool-button="crop"
                onClick={() => (tool === 'crop' || tool === 'lasso' ? toggle() : onTool('crop'))}
              >
                {tool === 'lasso' ? <Lasso /> : <Crop />}
              </IconButton>
            )}
          >
            {(close) => (
              <div className="shape-list">
                {(
                  [
                    ['crop', 'Box', Crop],
                    ['lasso', 'Draw around it', Lasso],
                  ] as const
                ).map(([t, label, Icon]) => (
                  <button
                    key={t}
                    type="button"
                    className="shape-item"
                    aria-pressed={tool === t}
                    onClick={() => {
                      onTool(t)
                      close()
                    }}
                  >
                    <Icon />
                    {label}
                  </button>
                ))}
              </div>
            )}
          </Popover>
        </>
      )}
      <span className="tool-gap" />
      <IconButton label="Undo" disabled={!store.canUndo} onClick={onUndo}>
        <Undo2 />
      </IconButton>
      <IconButton label="Redo" disabled={!store.canRedo} onClick={onRedo}>
        <Redo2 />
      </IconButton>
      {extra}
    </div>
  )
}

/**
 * Colors and thickness for the current tool, always one tap away. It has its own place beside the
 * page, because a floating palette would cover the margins that people write in. `keepSpace`
 * leaves the row in place for other tools, so that a fitted crop does not change size.
 */
export function StyleStrip({
  tool,
  vertical,
  keepSpace,
}: {
  tool: Tool
  vertical: boolean
  keepSpace?: boolean
}) {
  const s = useSettings()
  if (!isDrawTool(tool)) return keepSpace ? <div className="style-strip strip-bar" aria-hidden /> : null
  const style = s.styles[tool]
  const place = vertical ? (s.railSide === 'left' ? 'right' : 'left') : 'above'
  const names = new Map<string, string>(COLORS.map((c) => [c.hex, c.name]))
  return (
    <div
      className={`style-strip ${vertical ? 'strip-rail' : 'strip-bar'}`}
      role="group"
      aria-label="Color and thickness"
      data-ui
    >
      {COLORS.map((c) => (
        <Swatch
          key={c.hex}
          hex={c.hex}
          name={c.name}
          on={style.color === c.hex}
          pick={(color) => updateStyle(tool, { color })}
        />
      ))}
      <Popover
        label="Thickness and more colors"
        place={place}
        align="end"
        button={({ toggle }) => (
          <button
            type="button"
            className="width-btn"
            onClick={toggle}
            aria-label={tool === 'text' ? 'Text size and more colors' : 'Thickness and more colors'}
          >
            {tool === 'text' ? (
              <b>{style.width}</b>
            ) : (
              <i
                style={{
                  height: Math.min(22, Math.max(2, style.width * (tool === 'highlighter' ? 0.8 : 1.6))),
                  background: style.color,
                }}
              />
            )}
          </button>
        )}
      >
        {() => (
          <div className="pop-section">
            <div
              className="width-row"
              role="radiogroup"
              aria-label={tool === 'text' ? 'Text size' : 'Thickness'}
            >
              {WIDTHS[tool].map((w, i) => (
                <button
                  key={w}
                  type="button"
                  role="radio"
                  aria-checked={style.width === w}
                  aria-label={['Small', 'Medium', 'Large', 'Extra large'][i]}
                  onClick={() => updateStyle(tool, { width: w })}
                >
                  {tool === 'text' ? (
                    <b style={{ fontSize: 11 + i * 4 }}>A</b>
                  ) : (
                    <i style={{ height: 2 + i * 3.5 }} />
                  )}
                </button>
              ))}
            </div>
            <label className="range">
              {tool === 'text' ? 'Size' : 'Thickness'}
              <input
                type="range"
                min={tool === 'highlighter' ? 4 : tool === 'text' ? 7 : 0.4}
                max={tool === 'highlighter' ? 40 : tool === 'text' ? 36 : 10}
                step={tool === 'highlighter' || tool === 'text' ? 1 : 0.2}
                value={style.width}
                onChange={(e) => updateStyle(tool, { width: Number(e.target.value) })}
              />
            </label>
            {tool !== 'text' && (
              <label className="range">
                {tool === 'highlighter' ? 'Strength' : 'Opacity'}
                <input
                  type="range"
                  min={0.15}
                  max={1}
                  step={0.05}
                  value={style.opacity}
                  onChange={(e) => updateStyle(tool, { opacity: Number(e.target.value) })}
                />
              </label>
            )}
            <div className="more-colors">
              {s.customColors.map((hex) => (
                <Swatch
                  key={hex}
                  hex={hex}
                  name={hex}
                  on={style.color === hex}
                  pick={(color) => updateStyle(tool, { color })}
                />
              ))}
              <label className="add-color">
                <Plus />
                <span>Add a color</span>
                <input
                  type="color"
                  value={names.has(style.color) ? '#8a3ffc' : style.color}
                  onChange={(e) => {
                    const hex = e.target.value
                    updateStyle(tool, { color: hex })
                  }}
                  onBlur={(e) => {
                    const hex = e.target.value
                    if (!names.has(hex) && !s.customColors.includes(hex))
                      updateSettings({ customColors: [...s.customColors.slice(-6), hex] })
                  }}
                />
              </label>
            </div>
          </div>
        )}
      </Popover>
    </div>
  )
}

export function Swatch(p: { hex: string; name: string; on: boolean; pick: (hex: string) => void }) {
  return (
    <button
      type="button"
      className="swatch"
      aria-label={p.name}
      aria-pressed={p.on}
      title={p.name}
      onClick={() => p.pick(p.hex)}
    >
      <i style={{ background: p.hex }} />
    </button>
  )
}
