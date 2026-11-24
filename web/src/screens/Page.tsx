import type { ReactNode } from 'react'
import { Menu } from 'lucide-react'
import { IconButton } from '../ui/kit'

export function Page({ title, subtitle, onMenu, children, aside }: { title: string; subtitle?: ReactNode; onMenu: () => void; children: ReactNode; aside?: ReactNode }) {
  return (
    <main className="page">
      <div className="page-inner">
        <header className="page-head row" style={{ alignItems: 'flex-start' }}>
          <IconButton className="mobile-only" label="Menu" onClick={onMenu}><Menu size={20} /></IconButton>
          <div className="grow">
            <h1>{title}</h1>
            {subtitle ? <p>{subtitle}</p> : null}
          </div>
          {aside}
        </header>
        {children}
      </div>
    </main>
  )
}
