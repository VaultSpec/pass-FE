/** Sharing one item with a link (protocol.md §9), and changing how long a link lasts. */
import { useId, useState } from 'react'
import { Info } from 'lucide-react'
import { asksAboutCodes, dayText, emailsIn, endOf, MAX_DAYS, ONCE_DAYS, PERIODS } from '../lib/links'
import type { Period } from '../lib/links'
import { displayTitle, passkeysOf } from '../lib/items'
import { useStore } from '../lib/store'
import type { Item, ItemLink } from '../lib/store'
import { Button, ErrorText, Field, Modal, Toggle, useCopy, useToast } from '../ui/kit'

const DAY = 86_400_000
const longDate = (d: string | Date) => new Date(d).toLocaleDateString(undefined, { dateStyle: 'long' })

function PeriodPicker({ value, onChange, date, onDate, noOnce }:
  { value: Period; onChange: (p: Period) => void; date: string; onDate: (d: string) => void; noOnce?: boolean }) {
  const name = useId()
  return (
    <fieldset className="periods">
      <legend className="label">Link lasts</legend>
      <div className="chips">
        {PERIODS.filter((p) => !(noOnce && p.id === 'once')).map((p) => (
          <label key={p.id} className="chip"><input type="radio" name={name} checked={value === p.id} onChange={() => onChange(p.id)} />{p.label}</label>
        ))}
      </div>
      {value === 'custom' ? (
        <input className="input" type="date" aria-label="Last day" value={date} onChange={(e) => onDate(e.target.value)}
          min={dayText(Date.now())} max={dayText(Date.now() + MAX_DAYS * DAY)} />
      ) : null}
      <p className="hint">{value === 'once' ? `Stops working once it’s opened, or after ${ONCE_DAYS} days.`
        : value === 'custom' && !date ? `Up to ${MAX_DAYS} days.` : `Works until ${longDate(endOf(value, date).expiresAt)}.`}</p>
    </fieldset>
  )
}

export function ShareItemModal({ item, onClose }: { item: Item; onClose: () => void }) {
  const store = useStore(), copy = useCopy()
  const [period, setPeriod] = useState<Period>('7')
  const [date, setDate] = useState(() => dayText(Date.now() + 30 * DAY))
  const [named, setNamed] = useState(false)
  const [people, setPeople] = useState('')
  const [codes, setCodes] = useState(false)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [link, setLink] = useState<ItemLink | null>(null)
  const p = item.payload
  const left = [passkeysOf(p).length ? 'passkeys' : '', p.attachments?.length ? 'files' : ''].filter(Boolean).join(' and ')

  const make = async () => {
    const emails = named ? emailsIn(people) : []
    if (!emails) return setError('One of those isn’t an email address.')
    if (named && !emails.length) return setError('Add at least one email address.')
    if (period === 'custom' && !date) return setError('Choose the last day.')
    setWorking(true); setError(null)
    try { setLink(await store.shareItem(item, { ...endOf(period, date), emails, codes })) } catch (e) { setError((e as Error).message) }
    setWorking(false)
  }

  if (link) {
    return (
      <Modal title="Link ready" onClose={onClose} footer={<>
        <Button variant="secondary" onClick={onClose}>Done</Button>
        <Button onClick={() => copy(link.url!, 'Link copied')}>Copy Link</Button>
      </>}>
        <input className="input mono" readOnly value={link.url!} aria-label="Link" onFocus={(e) => e.currentTarget.select()} />
        <p className="muted small">
          {link.emails.length ? `Only ${link.emails.join(', ')} can open it, with a code we email them.` : 'Anyone with this link can open it, so send it privately.'}
          {' '}{link.once ? 'It opens once.' : `It works until ${longDate(link.expires_at)}.`} You can change or end it under Shared.
        </p>
      </Modal>
    )
  }
  return (
    <Modal title={`Share “${displayTitle(p)}”`} onClose={onClose} dismissable={!working} footer={<>
      <Button variant="secondary" onClick={onClose} disabled={working}>Cancel</Button>
      <Button onClick={make} working={working}>Create Link</Button>
    </>}>
      <PeriodPicker value={period} onChange={setPeriod} date={date} onDate={setDate} />
      <div>
        <span className="label">Who can open it</span>
        <div className="segmented wide" role="group" aria-label="Who can open it">
          <button type="button" aria-pressed={!named} onClick={() => setNamed(false)}>Anyone with the link</button>
          <button type="button" aria-pressed={named} onClick={() => setNamed(true)}>Only people I name</button>
        </div>
      </div>
      {named ? (
        <Field label="Their email addresses" hint="Each person confirms with a code we email them. They don’t need Pass.">
          <input className="input" value={people} onChange={(e) => setPeople(e.target.value)} placeholder="sam@example.com, maya@example.com" autoFocus autoComplete="off" spellCheck={false} />
        </Field>
      ) : null}
      {asksAboutCodes(p) ? (
        <div className="row">
          <div className="grow"><div style={{ fontWeight: 600 }}>Include one-time codes</div><p className="hint">They’ll be able to make codes for this account from now on.</p></div>
          <Toggle checked={codes} onChange={setCodes} label="Include one-time codes" />
        </div>
      ) : null}
      <p className="muted small row" style={{ alignItems: 'flex-start', gap: 8 }}><Info size={15} style={{ flex: 'none', marginTop: 2 }} />
        <span>They get a copy as it is now. Later changes aren’t shared{left ? `, and ${left} aren’t included` : ''}.</span></p>
      <ErrorText>{error}</ErrorText>
    </Modal>
  )
}

export function LinkTimeModal({ link, onClose }: { link: ItemLink; onClose: () => void }) {
  const store = useStore(), toast = useToast()
  const [period, setPeriod] = useState<Period>(link.once ? 'once' : 'custom')
  const [date, setDate] = useState(() => dayText(link.once ? Date.now() + 30 * DAY : new Date(link.expires_at)))
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const save = async () => {
    if (period === 'custom' && !date) return setError('Choose the last day.')
    setWorking(true); setError(null)
    try { await store.changeLink(link.id, endOf(period, date)); toast('Link updated'); onClose() } catch (e) { setError((e as Error).message); setWorking(false) }
  }
  return (
    <Modal title="Change how long it lasts" onClose={onClose} dismissable={!working} footer={<>
      <Button variant="secondary" onClick={onClose} disabled={working}>Cancel</Button>
      <Button onClick={save} working={working}>Save</Button>
    </>}>
      <PeriodPicker value={period} onChange={setPeriod} date={date} onDate={setDate} noOnce={link.views > 0} />
      <ErrorText>{error}</ErrorText>
    </Modal>
  )
}
