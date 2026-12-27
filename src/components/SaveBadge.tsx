import { Check, CloudOff, LoaderCircle, TriangleAlert } from 'lucide-react'
import { useEffect, useState } from 'react'
import { saveState } from '../lib/saveStatus'
import { useStore } from '../lib/store'

export function useOnline() {
  const [online, setOnline] = useState(navigator.onLine)
  useEffect(() => {
    const fn = () => setOnline(navigator.onLine)
    window.addEventListener('online', fn)
    window.addEventListener('offline', fn)
    return () => {
      window.removeEventListener('online', fn)
      window.removeEventListener('offline', fn)
    }
  }, [])
  return online
}

/** Saving, Saved or Problem saving. Quick saves do not flash. */
export function SaveBadge() {
  const { status, message } = useStore(saveState)
  const online = useOnline()
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    if (status !== 'saving') return setSlow(false)
    const t = setTimeout(() => setSlow(true), 250)
    return () => clearTimeout(t)
  }, [status])
  return (
    <span className="badges">
      {!online && (
        <span
          className="badge"
          title="You are offline. Reading and writing still work; asking an AI app needs the internet."
        >
          <CloudOff />
          <span>Offline</span>
        </span>
      )}
      <span className={`badge badge-${status}`} role="status" title={message || undefined}>
        {status === 'problem' ? <TriangleAlert /> : slow ? <LoaderCircle className="spin" /> : <Check />}
        <span>{status === 'problem' ? 'Problem saving' : slow ? 'Saving' : 'Saved'}</span>
      </span>
    </span>
  )
}
