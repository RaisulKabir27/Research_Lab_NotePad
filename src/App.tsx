import { Component, useEffect, useState, type ReactNode } from 'react'
import { registerSW } from 'virtual:pwa-register'
import { Library } from './components/Library'
import { Reader } from './components/Reader'
import { SnippetsView } from './components/SnippetsView'
import { Button, ConfirmHost, toast, ToastHost } from './components/ui'
import { useSettings } from './lib/settings'
import type { Id } from './lib/types'

type Route = { view: 'library' } | { view: 'snippets' } | { view: 'paper'; id: Id; page: number | null }

function parseRoute(hash: string): Route {
  const m = /^#\/paper\/([^/?]+)(?:\?page=(\d+))?$/.exec(hash)
  if (m) return { view: 'paper', id: decodeURIComponent(m[1]!), page: m[2] ? Number(m[2]) : null }
  if (hash === '#/snippets') return { view: 'snippets' }
  return { view: 'library' }
}

const go = (hash: string) => {
  window.location.hash = hash
}
const openPaper = (id: Id, page?: number) =>
  go(`#/paper/${encodeURIComponent(id)}${page === undefined ? '' : `?page=${page}`}`)

export function App() {
  const [route, setRoute] = useState(() => parseRoute(window.location.hash))
  const { theme } = useSettings()

  useEffect(() => {
    const fn = () => setRoute(parseRoute(window.location.hash))
    window.addEventListener('hashchange', fn)
    return () => window.removeEventListener('hashchange', fn)
  }, [])

  useEffect(() => {
    if (theme === 'system') delete document.documentElement.dataset.theme
    else document.documentElement.dataset.theme = theme
  }, [theme])

  useEffect(() => {
    const update = registerSW({
      onNeedRefresh: () =>
        toast(
          'A new version of ResearchLab is ready.',
          { label: 'Update', run: () => void update(true) },
          30_000,
        ),
    })
  }, [])

  return (
    <Guard>
      {route.view === 'library' && <Library onOpen={openPaper} onSnippets={() => go('#/snippets')} />}
      {route.view === 'snippets' && <SnippetsView onExit={() => go('')} onOpenPaper={openPaper} />}
      {route.view === 'paper' && (
        <Reader
          key={`${route.id}/${route.page}`}
          docId={route.id}
          startAt={route.page}
          onExit={() => go('')}
        />
      )}
      <ConfirmHost />
      <ToastHost />
    </Guard>
  )
}

/** Work is saved after every change, so if the screen fails, starting it again loses nothing. */
class Guard extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  override render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className="reader-message">
        <h1>Something went wrong</h1>
        <p>Your papers and marks are saved. Start ResearchLab again to continue.</p>
        <Button
          kind="primary"
          onClick={() => {
            window.location.hash = ''
            window.location.reload()
          }}
        >
          Start again
        </Button>
      </div>
    )
  }
}
