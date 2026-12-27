import { liveQuery } from 'dexie'
import { X } from 'lucide-react'
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type DependencyList,
  type ReactNode,
} from 'react'
import { createStore, useStore } from '../lib/store'

/** Read from the database and stay up to date as it changes. Undefined while loading. */
export function useLive<T>(query: () => Promise<T>, deps: DependencyList): T | undefined {
  const [value, setValue] = useState<T>()
  useEffect(() => {
    const sub = liveQuery(query).subscribe({
      next: setValue,
      error: (e: unknown) => {
        if (import.meta.env.DEV) console.error(e)
      },
    })
    return () => sub.unsubscribe()
    // The caller lists what the query depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  return value
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  kind?: 'primary' | 'plain' | 'quiet' | 'danger'
  icon?: ReactNode
}
export function Button({ kind = 'plain', icon, children, className = '', ...rest }: ButtonProps) {
  return (
    <button type="button" className={`btn btn-${kind} ${className}`} {...rest}>
      {icon}
      {children && <span>{children}</span>}
    </button>
  )
}

type IconButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean }
export function IconButton({ label, active, className = '', children, ...rest }: IconButtonProps) {
  return (
    <button
      type="button"
      className={`icon-btn ${className}`}
      aria-label={label}
      title={label}
      aria-pressed={active}
      {...rest}
    >
      {children}
    </button>
  )
}

interface DialogProps {
  title: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  size?: 'small' | 'medium' | 'large'
}
export function Dialog({ title, onClose, children, footer, size = 'medium' }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  useLayoutEffect(() => {
    const d = ref.current!
    if (!d.open) d.showModal()
    return () => d.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className={`dialog dialog-${size}`}
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onPointerDown={(e) => {
        if (e.target === ref.current) onClose()
      }}
    >
      <div className="dialog-body">
        <header className="dialog-head">
          <h2 id={id}>{title}</h2>
          <IconButton label="Close" onClick={onClose}>
            <X />
          </IconButton>
        </header>
        <div className="dialog-main">{children}</div>
        {footer && <footer className="dialog-foot">{footer}</footer>}
      </div>
    </dialog>
  )
}

export interface ConfirmRequest {
  title: string
  body: string
  action: string
  danger?: boolean
}
const confirmState = createStore<{ req: ConfirmRequest | null; resolve: ((ok: boolean) => void) | null }>({
  req: null,
  resolve: null,
})
export const confirmAction = (req: ConfirmRequest) =>
  new Promise<boolean>((resolve) => confirmState.set({ req, resolve }))

export function ConfirmHost() {
  const { req, resolve } = useStore(confirmState)
  if (!req) return null
  const done = (ok: boolean) => {
    confirmState.set({ req: null, resolve: null })
    resolve?.(ok)
  }
  return (
    <Dialog
      title={req.title}
      size="small"
      onClose={() => done(false)}
      footer={
        <>
          <Button onClick={() => done(false)}>Cancel</Button>
          <Button kind={req.danger ? 'danger' : 'primary'} onClick={() => done(true)}>
            {req.action}
          </Button>
        </>
      }
    >
      <p>{req.body}</p>
    </Dialog>
  )
}

interface Toast {
  id: number
  text: string
  action?: { label: string; run: () => void }
}
const toasts = createStore<{ list: Toast[] }>({ list: [] })
let nextToast = 1
export function toast(text: string, action?: Toast['action'], ms = 4500): void {
  const id = nextToast++
  toasts.set((s) => ({ list: [...s.list.slice(-1), { id, text, action }] }))
  setTimeout(
    () => toasts.set((s) => ({ list: s.list.filter((t) => t.id !== id) })),
    action ? Math.max(ms, 8000) : ms,
  )
}
export function ToastHost() {
  const { list } = useStore(toasts)
  const ref = useRef<HTMLDivElement>(null)
  // Dialogs sit in the browser's top layer; a popover puts the messages above them.
  useEffect(() => {
    const el = ref.current
    if (!el || typeof el.showPopover !== 'function') return
    try {
      if (el.matches(':popover-open')) el.hidePopover()
      if (list.length) el.showPopover()
    } catch {
      // Without popover support, messages still show under an open dialog.
    }
  }, [list])
  return (
    <div ref={ref} popover="manual" className="toasts" role="status" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className="toast">
          <span>{t.text}</span>
          {t.action && (
            <button
              type="button"
              onClick={() => {
                t.action!.run()
                toasts.set((s) => ({ list: s.list.filter((x) => x.id !== t.id) }))
              }}
            >
              {t.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  )
}

interface PopoverProps {
  button: (p: { open: boolean; toggle: () => void }) => ReactNode
  children: (close: () => void) => ReactNode
  place?: 'below' | 'above' | 'right' | 'left'
  align?: 'start' | 'end'
  label: string
}
export function Popover({ button, children, place = 'below', align = 'start', label }: PopoverProps) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const close = useCallback(() => setOpen(false), [])
  useEffect(() => {
    if (!open) return
    const outside = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      // Escape closes only this, not whatever is underneath.
      e.stopPropagation()
      setOpen(false)
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('keydown', key)
    }
  }, [open])
  // The panel is placed with fixed coordinates, so scrolling toolbars cannot cut it off.
  useLayoutEffect(() => {
    const p = panel.current
    const b = ref.current?.getBoundingClientRect()
    if (!open || !p || !b) return
    const { offsetWidth: w, offsetHeight: h } = p
    const m = 8
    let x = align === 'end' ? b.right - w : b.left
    let y = b.bottom + m
    if (place === 'above') y = b.top - h - m
    if (place === 'right' || place === 'left') {
      x = place === 'right' ? b.right + m : b.left - w - m
      y = b.top
    }
    p.style.left = `${Math.max(m, Math.min(x, window.innerWidth - w - m))}px`
    p.style.top = `${Math.max(m, Math.min(y, window.innerHeight - h - m))}px`
  })
  return (
    <div className="popover" ref={ref} data-ui>
      {button({ open, toggle: () => setOpen((o) => !o) })}
      {open && (
        <div ref={panel} className="popover-panel" role="dialog" aria-label={label}>
          {children(close)}
        </div>
      )}
    </div>
  )
}

export function MenuItem({
  icon,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { icon?: ReactNode }) {
  return (
    <button type="button" className="menu-item" {...rest}>
      {icon}
      <span>{children}</span>
    </button>
  )
}

export function Segmented<T extends string>(props: {
  label: string
  value: T
  options: { value: T; label: string }[]
  onChange: (v: T) => void
}) {
  return (
    <div className="segmented" role="radiogroup" aria-label={props.label}>
      {props.options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === props.value}
          onClick={() => props.onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Switch(props: {
  label: string
  hint?: string
  checked: boolean
  onChange: (v: boolean) => void
}) {
  const id = useId()
  return (
    <div className="switch-row">
      <label htmlFor={id}>
        {props.label}
        {props.hint && <small>{props.hint}</small>}
      </label>
      <input
        id={id}
        type="checkbox"
        role="switch"
        className="switch"
        checked={props.checked}
        onChange={(e) => props.onChange(e.target.checked)}
      />
    </div>
  )
}

export function useMedia(query: string): boolean {
  const [on, setOn] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const m = window.matchMedia(query)
    const fn = () => setOn(m.matches)
    fn()
    m.addEventListener('change', fn)
    return () => m.removeEventListener('change', fn)
  }, [query])
  return on
}

export function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  if (bytes < 1024 ** 3) return `${(bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`
}

export function formatDay(t: number | null): string {
  if (!t) return 'not opened yet'
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const days = Math.round((day(new Date()) - day(new Date(t))) / 86_400_000)
  if (days <= 0) return 'today'
  if (days === 1) return 'yesterday'
  if (days < 7) return `${days} days ago`
  return new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
}
