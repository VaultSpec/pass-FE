import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, X } from 'lucide-react'

/**
 * A short guided look around the vault, the same tour as Pass for iPhone and Android and VaultSpec Mail: each stop lifts a real part of the app out of a dimmed page and says what
 * it does. Steps may set the app up first (back to the list, open the menu on a phone). A stop whose part isn't on screen is
 * skipped. Esc or Skip ends it; the arrow keys move between stops.
 */
export interface TourStep {
  id: string
  title: string
  text: string
  /** The part to light up: one element, or several (their outline is drawn around all of them). None: a centred card. */
  target?: () => Element[] | Element | null
  /** Sets the app up for this stop, e.g. opens the menu on a phone. */
  before?: () => void
}

interface Box { top: number; left: number; width: number; height: number }

const PAD = 6
const visible = (r: DOMRect) => r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth

function boxOf(step: TourStep): Box | null {
  const found = step.target?.()
  if (!found) return null
  const list = (Array.isArray(found) ? found : [found]).map((e) => e.getBoundingClientRect()).filter(visible)
  if (!list.length) return null
  const top = Math.max(0, Math.min(...list.map((r) => r.top)) - PAD)
  const left = Math.max(0, Math.min(...list.map((r) => r.left)) - PAD)
  const bottom = Math.min(innerHeight, Math.max(...list.map((r) => r.bottom)) + PAD)
  const right = Math.min(innerWidth, Math.max(...list.map((r) => r.right)) + PAD)
  return { top, left, width: right - left, height: bottom - top }
}

export function Tour({ steps, onDone }: { steps: TourStep[]; onDone: (finished: boolean) => void }) {
  const [i, setI] = useState(0)
  const [box, setBox] = useState<Box | null>(null)
  const [ready, setReady] = useState(false)
  const dir = useRef(1)
  const card = useRef<HTMLDivElement>(null)
  // The app rebuilds its steps on every render; the tour reacts only to moving between stops
  const stepsRef = useRef(steps); stepsRef.current = steps
  const doneRef = useRef(onDone); doneRef.current = onDone
  const step = steps[i]

  // Set up the stop, then wait for its part to appear (the menu slides in); skip it if it never does
  useEffect(() => {
    let cancelled = false
    const step = stepsRef.current[i]
    const count = stepsRef.current.length
    setReady(false)
    step.before?.()
    if (!step.target) { setBox(null); setReady(true); return }
    const started = performance.now()
    // A part further down a list (the sidebar's tools) is brought into view first; the outline follows it as it scrolls
    let shown = false
    const show = () => {
      if (shown) return
      const found = step.target?.()
      const first = Array.isArray(found) ? found[0] : found
      if (!first) return
      shown = true
      first.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
    }
    const look = () => {
      if (cancelled) return
      show()
      const b = boxOf(step)
      if (b) { setBox(b); setReady(true); follow(b, performance.now()); return }
      if (performance.now() - started > 900) {
        const next = i + dir.current
        if (next >= 0 && next < count) setI(next); else doneRef.current(next >= count)
        return
      }
      requestAnimationFrame(look)
    }
    // The menu may still be sliding in: keep the outline on the part until it has stood still a moment
    const same = (x: Box, y: Box) => Math.abs(x.top - y.top) < 1 && Math.abs(x.left - y.left) < 1 && Math.abs(x.width - y.width) < 1 && Math.abs(x.height - y.height) < 1
    const follow = (last: Box, since: number) => {
      if (cancelled || performance.now() - since > 1200) return
      requestAnimationFrame(() => {
        // The tour may have moved on while this frame waited: never draw the last stop's part over the new one
        if (cancelled) return
        const b = boxOf(step)
        if (!b) return
        if (!same(b, last)) setBox(b)
        follow(b, since)
      })
    }
    // Let a sliding menu settle before measuring
    const t = setTimeout(look, step.before ? 260 : 0)
    return () => { cancelled = true; clearTimeout(t) }
  }, [i])

  // Follow the part when the window changes size or the page scrolls
  useEffect(() => {
    const again = () => { const step = stepsRef.current[i]; if (step.target) setBox(boxOf(step)) }
    addEventListener('resize', again)
    addEventListener('scroll', again, true)
    return () => { removeEventListener('resize', again); removeEventListener('scroll', again, true) }
  }, [i])

  useLayoutEffect(() => { if (ready) card.current?.focus() }, [ready, i])

  const go = useCallback((d: number) => {
    dir.current = d
    const next = i + d
    if (next < 0) return
    if (next >= stepsRef.current.length) doneRef.current(true); else setI(next)
  }, [i])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); doneRef.current(false) }
      else if (e.key === 'ArrowRight') { e.preventDefault(); go(1) }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); go(-1) }
    }
    addEventListener('keydown', onKey, true)
    return () => removeEventListener('keydown', onKey, true)
  }, [go])

  // The card sits below the lit part if there's room, else above, else beside; always inside the window
  const W = Math.min(340, innerWidth - 32)
  let pos: React.CSSProperties
  if (!box) pos = { top: '50%', left: '50%', transform: 'translate(-50%, -50%)' }
  else {
    const below = innerHeight - (box.top + box.height)
    const left = Math.min(Math.max(16, box.left), innerWidth - W - 16)
    if (below >= 220) pos = { top: box.top + box.height + 12, left }
    else if (box.top >= 220) pos = { top: box.top - 12, left, transform: 'translateY(-100%)' }
    else if (innerWidth - (box.left + box.width) >= W + 28) pos = { top: Math.min(Math.max(16, box.top), innerHeight - 260), left: box.left + box.width + 12 }
    else pos = { bottom: 16, left: (innerWidth - W) / 2 }
  }
  const last = i === steps.length - 1

  return (
    <div className="tour" role="presentation">
      {box ? <div className="tour-hole" style={{ top: box.top, left: box.left, width: box.width, height: box.height }} />
           : <div className="tour-scrim" />}
      <div ref={card} key={step.id} className={`tour-card${ready ? ' on' : ''}`} style={{ ...pos, width: W }} role="dialog" aria-modal="true"
           aria-labelledby="tour-title" aria-describedby="tour-text" tabIndex={-1}>
        <div className="tour-top">
          <span className="tour-count">{i + 1} of {steps.length}</span>
          <button className="icon-btn" aria-label="End the tour" onClick={() => onDone(false)}><X size={16} /></button>
        </div>
        <h2 id="tour-title">{step.title}</h2>
        <p id="tour-text">{step.text}</p>
        <div className="tour-progress" aria-hidden="true">{steps.map((s, n) => <i key={s.id} className={n <= i ? 'done' : ''} />)}</div>
        <div className="tour-actions">
          {i > 0 ? <button className="btn btn-secondary btn-sm" onClick={() => go(-1)}><ArrowLeft size={14} />Back</button>
                 : <button className="btn btn-secondary btn-sm" onClick={() => onDone(false)}>Skip</button>}
          <button className="btn btn-primary btn-sm" onClick={() => go(1)}>{last ? 'Done' : i === 0 ? 'Show Me' : <>Next<ArrowRight size={14} /></>}</button>
        </div>
      </div>
    </div>
  )
}

/** Whether this account has had its tour on this device. Kept in the browser only. */
export const tourSeen = (who: string) => localStorage.getItem(`vsp.tour.v1.${who}`) === 'done'
export const markTourSeen = (who: string) => localStorage.setItem(`vsp.tour.v1.${who}`, 'done')
