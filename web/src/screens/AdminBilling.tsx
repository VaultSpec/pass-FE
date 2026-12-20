/**
 * An organisation's plan, seats and invoices (business plan B5). Paying opens a page of its own on the API's address:
 * Razorpay's script must never run here, where it could read an unlocked vault.
 */
import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { AlertTriangle, CreditCard, ExternalLink, FileText, Info, Minus, Plus, Printer, Receipt } from 'lucide-react'
import type { Bill, Billing, BillingDetails } from '../lib/api'
import { beforeTax, countries, countryName, longDate, money, standing, STATES } from '../lib/billing'
import { useStore } from '../lib/store'
import type { OrgInfo } from '../lib/store'
import { Button, Confirm, ErrorText, Field, IconButton, Modal, Spinner, useToast } from '../ui/kit'

const SEATS_MOST = 5_000

export function BillingTab({ org, billing: b, onChange }: { org: OrgInfo; billing: Billing | null; onChange: (b: Billing) => void }) {
  const store = useStore()
  const toast = useToast()
  const [seats, setSeats] = useState<number | null>(null)
  const [working, setWorking] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<'details' | 'subscribe' | null>(null)
  const [cancelling, setCancelling] = useState(false)
  const [bill, setBill] = useState<Bill | null>(null)
  const waiting = !!b?.pay_url && b.can_change

  // The payment page is in another tab: look again when they come back from it
  useEffect(() => {
    if (!waiting) return
    const look = () => { if (document.visibilityState === 'visible') void store.billingAction(org.id, 'refresh').then(onChange).catch(() => { /* the button tries again */ }) }
    document.addEventListener('visibilitychange', look)
    window.addEventListener('focus', look)
    return () => { document.removeEventListener('visibilitychange', look); window.removeEventListener('focus', look) }
  }, [waiting, store, org.id, onChange])

  if (!b) return <div className="empty"><Spinner /></div>
  const act = async (id: string, fn: () => Promise<Billing>, done?: string) => {
    setWorking(id); setError(null)
    try { const now = await fn(); onChange(now); setSeats(null); if (done) toast(done); return now } catch (e) { setError((e as Error).message); return null } finally { setWorking(null) }
  }
  const paying = b.state === 'paying', now = standing(b)
  const currency = paying && b.currency ? b.currency : b.details ? (b.details.country === 'IN' ? 'INR' : 'USD') : null
  const price = (c: string) => `${money(b.prices[c], c)} per person a month`
  const wanted = seats ?? b.next_seats ?? b.seats ?? Math.max(1, b.people), least = Math.max(1, b.people)
  const subscribe = () => act('plan', () => store.billingAction(org.id, 'subscribe', wanted))

  return <>
    <section className="card section" style={{ padding: 20, gap: 16 }}>
      <div>
        <h2 style={{ fontSize: 18 }}>{now.title}</h2>
        <p className="muted" style={{ marginTop: 4 }}>{now.text}</p>
      </div>
      <dl className="plan">
        <div><dt>Price</dt><dd>{currency ? price(currency) : `${price('INR')} in India, ${money(b.prices.USD, 'USD')} elsewhere`}</dd></div>
        <div><dt>Seats</dt><dd>{b.seats === null ? `No limit yet · ${b.people} in use` : `${b.people} of ${b.seats} in use`}{b.seats !== null && b.next_seats !== null && b.next_seats !== b.seats ? ` · ${b.next_seats} ${waiting ? 'once approved' : 'from the next payment'}` : ''}</dd></div>
        {paying && b.currency ? <div><dt>Each month</dt><dd>{money(b.prices[b.currency] * (waiting ? b.seats! : b.next_seats ?? b.seats!), b.currency)}</dd></div> : null}
      </dl>

      {waiting ? (
        <div className="notice" role="status"><CreditCard size={18} />
          <span className="grow">{b.state === 'failed' && b.next_seats === null ? 'Fix the payment on Razorpay’s page. You can use another card or UPI there.'
            : `Approve ${b.next_seats} ${b.next_seats === 1 ? 'seat' : 'seats'} on the payment page, by card, UPI or bank account. Nothing changes until you do.`}
            <span className="row" style={{ marginTop: 10, flexWrap: 'wrap' }}>
              <a className="btn btn-primary btn-sm" href={b.pay_url!} target="_blank" rel="noopener noreferrer">Open Payment Page<ExternalLink size={14} /></a>
              <Button variant="secondary" size="sm" working={working === 'refresh'} onClick={() => act('refresh', () => store.billingAction(org.id, 'refresh'))}>I’ve Done It</Button>
            </span></span>
        </div>
      ) : null}

      {b.can_change && !org.frozen ? (
        <div className="row plan-seats">
          <div className="stepper" role="group" aria-label="Seats">
            <IconButton label="One seat fewer" disabled={wanted <= least || !!working} onClick={() => setSeats(wanted - 1)}><Minus size={16} /></IconButton>
            <input className="input" type="number" inputMode="numeric" aria-label="Number of seats" min={least} max={SEATS_MOST} value={wanted || ''} disabled={!!working}
              onChange={(e) => setSeats(Math.min(SEATS_MOST, Math.max(0, Math.floor(Number(e.target.value) || 0))))} />
            <IconButton label="One seat more" disabled={wanted >= SEATS_MOST || !!working} onClick={() => setSeats(wanted + 1)}><Plus size={16} /></IconButton>
          </div>
          <span className="grow small muted">{wanted < least ? `${b.people} people need a seat. Remove or suspend someone first.`
            : currency ? `${wanted} × ${money(b.prices[currency], currency)} = ${money(wanted * b.prices[currency], currency)} a month` : `${wanted} ${wanted === 1 ? 'seat' : 'seats'}`}</span>
          {paying ? <Button size="sm" working={working === 'seats'} disabled={wanted < least || !!working || wanted === (b.next_seats ?? b.seats)}
            onClick={async () => { const r = await act('seats', () => store.setSeats(org.id, wanted)); if (r) toast(r.pay_url ? 'Approve the change on the payment page' : r.next_seats ? `${r.next_seats} seats from the next payment` : `You now have ${r.seats} seats`) }}>Change Seats</Button>
            : <Button size="sm" working={working === 'plan'} disabled={wanted < least || !!working || (waiting && wanted === b.next_seats)} onClick={() => { if (b.details) void subscribe(); else setEditing('subscribe') }}>{waiting ? 'Change' : 'Choose Plan'}</Button>}
        </div>
      ) : null}
      {paying && b.can_change ? <p className="muted small">More seats work at once, and the rest of this month is charged for them. Fewer seats apply from the next payment.</p>
        : b.state === 'trial' && b.can_change ? <p className="muted small">If you choose a plan now, the first payment is taken when the trial ends.</p> : null}
      <ErrorText>{error}</ErrorText>
    </section>
    {!b.can_change ? <div className="notice info small"><Info size={16} /><span>Owners and people with the billing role change the plan.</span></div> : null}

    <section className="section" style={{ gap: 6 }}>
      <h2 className="group-title" style={{ margin: '0 4px' }}>Invoice details</h2>
      <div className="group">
        <div className="group-row">
          <span className="ico"><FileText size={17} /></span>
          <span className="grow">{b.details ? <><span style={{ display: 'block', fontWeight: 600 }}>{b.details.name}</span><span className="muted small">{[b.details.address.replace(/\s*\n\s*/g, ', '), countryName(b.details.country), b.details.tax_id].filter(Boolean).join(' · ')}</span></>
            : <span className="muted small">Who invoices are made out to. Needed before you choose a plan.</span>}</span>
          {b.can_change && !org.frozen ? <Button variant="secondary" size="sm" onClick={() => setEditing('details')}>{b.details ? 'Change' : 'Add'}</Button> : null}
        </div>
      </div>
    </section>

    <section className="section" style={{ gap: 6 }}>
      <h2 className="group-title" style={{ margin: '0 4px' }}>Invoices</h2>
      <div className="group">
        {b.bills.map((x) => (
          <button key={x.id} className="group-row" onClick={() => setBill(x)}>
            <span className="ico"><Receipt size={17} /></span>
            <span className="grow"><span style={{ display: 'block', fontWeight: 600 }}>{longDate(x.paid_at)}</span><span className="muted small">{x.number} · {x.seats} {x.seats === 1 ? 'seat' : 'seats'}</span></span>
            <span style={{ fontVariantNumeric: 'tabular-nums' }}>{money(x.total, x.currency)}</span>
          </button>
        ))}
        {!b.bills.length ? <div className="group-row muted small">They appear here after each payment.</div> : null}
      </div>
    </section>
    {b.can_change && (paying || b.state === 'failed') ? <button className="link-btn small" style={{ alignSelf: 'flex-start', color: 'var(--danger)' }} onClick={() => setCancelling(true)}>Cancel plan</button> : null}

    {editing ? <DetailsModal details={b.details} working={working === 'details'} error={error} action={editing === 'subscribe' ? 'Continue' : 'Save'}
      onClose={() => { setEditing(null); setError(null) }}
      onSave={async (d) => {
        if (!await act('details', () => store.setBillingDetails(org.id, d), editing === 'details' ? 'Invoice details saved' : undefined)) return
        const go = editing === 'subscribe'
        setEditing(null)
        if (go) void subscribe()
      }} /> : null}
    {cancelling ? <Confirm title="Cancel the plan?" action="Cancel Plan" keep="Keep Plan" danger onClose={() => setCancelling(false)}
      onConfirm={async () => { onChange(await store.billingAction(org.id, 'cancel')); setSeats(null); toast('Plan cancelled') }}
      message={<>Nothing more is charged. {paying && b.ends_at ? `${org.name} can use everything until ${longDate(b.ends_at)}, and work vaults become read-only 14 days after that.` : 'Work vaults become read-only once the grace period ends.'} Nothing is deleted, and you can choose a plan again at any time.</>} /> : null}
    {bill ? <Invoice bill={bill} onClose={() => setBill(null)} /> : null}
  </>
}

const EMPTY: BillingDetails = { name: '', address: '', country: 'IN', state: null, tax_id: null }

function DetailsModal({ details, working, error, action, onSave, onClose }: {
  details: BillingDetails | null; working: boolean; error: string | null; action: string; onSave: (d: BillingDetails) => void; onClose: () => void
}) {
  const [d, setD] = useState(details ?? EMPTY)
  const all = useMemo(countries, [])
  const set = (change: Partial<BillingDetails>) => setD((old) => ({ ...old, ...change }))
  const india = d.country === 'IN', gstin = india && !!d.tax_id?.trim()
  const ready = d.name.trim() && d.address.trim() && (!india || d.state || gstin)
  const save = () => onSave({ ...d, name: d.name.trim(), address: d.address.trim(), tax_id: d.tax_id?.trim() || null, state: india && !gstin ? d.state : null })
  return (
    <Modal title="Invoice details" onClose={onClose} dismissable={!working} footer={<>
      <Button variant="secondary" onClick={onClose} disabled={working}>Cancel</Button>
      <Button onClick={save} working={working} disabled={!ready}>{action}</Button>
    </>}>
      <form className="section" style={{ gap: 14 }} onSubmit={(e) => { e.preventDefault(); if (ready) save() }}>
        <Field label="Company or person"><input className="input" value={d.name} maxLength={120} autoFocus autoComplete="organization" onChange={(e) => set({ name: e.target.value })} /></Field>
        <Field label="Address"><textarea className="input" rows={3} value={d.address} maxLength={400} autoComplete="street-address" onChange={(e) => set({ address: e.target.value })} /></Field>
        <Field label="Country"><select className="select" value={d.country} onChange={(e) => set({ country: e.target.value, tax_id: null, state: null })}>
          {all.map(([code, name]) => <option key={code} value={code}>{name}</option>)}</select></Field>
        <Field label={india ? 'GSTIN (optional)' : 'Tax number (optional)'}><input className="input mono" value={d.tax_id ?? ''} maxLength={india ? 15 : 40} autoCapitalize="characters" spellCheck={false}
          onChange={(e) => set({ tax_id: india ? e.target.value.toUpperCase().replace(/\s/g, '') : e.target.value })} /></Field>
        {india && !gstin ? <Field label="State"><select className="select" value={d.state ?? ''} onChange={(e) => set({ state: e.target.value || null })}>
          <option value="">Choose a state</option>{STATES.map(([code, name]) => <option key={code} value={code}>{name}</option>)}</select></Field> : null}
        <p className="muted small">VaultSpec can read these details. They appear on invoices from now on.</p>
        <button hidden disabled={!ready || working} />
      </form>
      <ErrorText>{error}</ErrorText>
    </Modal>
  )
}

function Invoice({ bill, onClose }: { bill: Bill; onClose: () => void }) {
  return (
    <Modal title={`Invoice ${bill.number}`} onClose={onClose} footer={<>
      <Button variant="secondary" onClick={onClose}>Close</Button>
      <Button onClick={() => window.print()}><Printer size={16} />Print or Save as PDF</Button>
    </>}>
      <InvoicePaper bill={bill} />
      {createPortal(<div className="print-only"><InvoicePaper bill={bill} /></div>, document.body)}
    </Modal>
  )
}

function InvoicePaper({ bill: b }: { bill: Bill }) {
  const state = (code?: string | null) => STATES.find(([c]) => c === code)?.[1]
  const taxed = b.taxes.length > 0, india = b.buyer.country === 'IN', place = india ? state(b.buyer.state) : null
  return (
    <div className="invoice">
      <header><b>{taxed ? 'Tax invoice' : 'Invoice'}</b><span>{b.number}<br />{longDate(b.paid_at)}</span></header>
      <div className="parties">
        <div><span className="muted small">From</span><b>{b.seller.name || 'VaultSpec'}</b><span className="lines">{b.seller.address}</span>{b.seller.gstin ? <span>GSTIN {b.seller.gstin}</span> : null}</div>
        <div><span className="muted small">To</span><b>{b.buyer.name}</b><span className="lines">{b.buyer.address}</span>{b.buyer.country ? <span>{countryName(b.buyer.country)}</span> : null}
          {b.buyer.tax_id ? <span>{india ? 'GSTIN' : 'Tax number'} {b.buyer.tax_id}</span> : null}{place ? <span>Place of supply: {place} ({b.buyer.state})</span> : null}</div>
      </div>
      <table>
        <thead><tr><th>Item</th><th>Amount</th></tr></thead>
        <tbody>
          <tr><td>VaultSpec Pass for Business, {b.seats} {b.seats === 1 ? 'seat' : 'seats'}
            {b.period_start && b.period_end ? <span className="muted small lines">{longDate(b.period_start)} to {longDate(b.period_end)}</span> : null}
            {b.seller.sac ? <span className="muted small lines">SAC {b.seller.sac}</span> : null}</td><td>{money(beforeTax(b), b.currency)}</td></tr>
          {b.taxes.map((t) => <tr key={t.name}><td>{t.name} {t.percent}%</td><td>{money(t.amount, b.currency)}</td></tr>)}
        </tbody>
        <tfoot><tr><th>Total paid</th><th>{money(b.total, b.currency)}</th></tr></tfoot>
      </table>
    </div>
  )
}

/** On the panel's other tabs, once there's something to do about the plan. */
export function PlanNotice({ billing, onOpen }: { billing: Billing | null; onOpen: () => void }) {
  if (!billing?.enabled) return null
  const now = standing(billing)
  return now.urgent ? (
    <div className="notice" role="status"><AlertTriangle size={18} /><span className="grow"><b>{now.title}.</b> {now.text}</span>
      <Button size="sm" variant="secondary" onClick={onOpen}>Billing</Button></div>
  ) : null
}
