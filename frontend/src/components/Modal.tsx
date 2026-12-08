import { useEffect, useId, type ReactNode } from 'react'
import { Icon } from './Icon'

interface ModalProps {
  title: string
  subtitle?: string
  onClose(): void
  children: ReactNode
}

export function Modal({ title, subtitle, onClose, children }: ModalProps) {
  const id = useId()
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="gb-modal-back" onPointerDown={e => e.target === e.currentTarget && onClose()}>
      <div className="gb-modal" role="dialog" aria-modal="true" aria-labelledby={id}>
        <div className="gb-modal-head">
          <div>
            <h2 id={id}>{title}</h2>
            {subtitle && <p className="gb-modal-sub">{subtitle}</p>}
          </div>
          <button onClick={onClose} className="gb-btn gb-btn-ghost gb-btn-icon" aria-label="Close">
            <Icon name="x" size={18} />
          </button>
        </div>
        {children}
      </div>
    </div>
  )
}
