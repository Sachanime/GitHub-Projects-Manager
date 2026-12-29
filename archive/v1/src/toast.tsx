import { createContext, useCallback, useContext, useState, type ReactNode } from 'react'

type Tone = 'success' | 'danger'
type Toast = { id: number; text: string; tone: Tone }

const Context = createContext<(text: string, tone: Tone) => void>(() => {})
export const useToast = () => useContext(Context)

let nextId = 0

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  const close = (id: number) => setToasts((all) => all.filter((t) => t.id !== id))
  const push = useCallback((text: string, tone: Tone) => {
    const id = nextId++
    setToasts((all) => [...all, { id, text, tone }])
    setTimeout(() => close(id), tone === 'danger' ? 10_000 : 4000)
  }, [])
  return (
    <Context value={push}>
      {children}
      <div className="toasts" role="status">
        {toasts.map((t) => (
          <button key={t.id} type="button" className={`flash ${t.tone}`} title="Fermer" onClick={() => close(t.id)}>
            {t.text}
          </button>
        ))}
      </div>
    </Context>
  )
}
