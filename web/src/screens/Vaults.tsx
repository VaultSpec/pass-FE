import { useEffect, useState } from 'react'
import { Check, ChevronRight, Plus, Settings2, Users } from 'lucide-react'
import { formatBytes, NEW_ITEM_GROUPS, TYPES } from '../lib/items'
import type { ItemType } from '../lib/items'
import type { StorageUsage } from '../lib/api'
import { useStore } from '../lib/store'
import type { Item, OrgInfo, VaultInfo } from '../lib/store'
import { Button, Confirm, ErrorText, Field, Modal, Spinner, useToast } from '../ui/kit'
import { TypeDisc, VAULT_ICONS, VaultBadge } from '../ui/itemIcons'
import { Ph } from '../ui/phosphor'
import { SharingModal } from './Sharing'
import { isManager, vaultGroups } from '../lib/orgs'

export const roleLabel = (role: string) =>
  role === 'owner' ? 'Yours' : role === 'admin' ? 'Shared · admin' : role === 'editor' ? 'Shared · can edit' : 'Shared · view only'

/** Who else can open an organisation's vaults, said wherever they're listed. */
export const orgAccess = (name: string) => `${name}’s owners can open these vaults`
const vaultLabel = (v: VaultInfo) => v.kind === 'private' ? 'Private to you at work' : roleLabel(v.role)

function GroupHead({ org, split }: { org: OrgInfo | null; split: boolean }) {
  if (!split) return null
  return (
    <div style={{ padding: '4px 4px 0' }}>
      <div className="group-title" style={{ margin: 0 }}>{org?.name ?? 'Personal'}</div>
      <div className="muted small">{org ? orgAccess(org.name) : 'Only you, and people you share with'}</div>
    </div>
  )
}

const count = (n: number) => `${n} item${n === 1 ? '' : 's'}`

export function NewItemModal({ onPick, onClose }: { onPick: (t: ItemType) => void; onClose: () => void }) {
  return (
    <Modal title="New Item" onClose={onClose} wide>
      {NEW_ITEM_GROUPS.map(([group, types]) => (
        <div key={group} className="section" style={{ gap: 6 }}>
          <div className="group-title" style={{ margin: '4px 4px 0' }}>{group}</div>
          <div className="type-grid">
            {types.map((t) => (
              <button key={t} className="type-option" onClick={() => onPick(t)}>
                <TypeDisc type={t} size={38} />{TYPES[t].label}
              </button>
            ))}
          </div>
        </div>
      ))}
    </Modal>
  )
}

export function VaultPicker({ onPick, onManage, onClose }: { onPick: (id: string | null) => void; onManage: () => void; onClose: () => void }) {
  const store = useStore()
  const row = (v: VaultInfo | null) => {
    const selected = store.selectedVault === (v?.id ?? null)
    const n = v ? store.items.filter((i) => i.vaultId === v.id).length : store.items.length
    return (
      <button key={v?.id ?? 'all'} className="group-row" onClick={() => onPick(v?.id ?? null)}>
        <VaultBadge icon={v?.icon} all={!v} size={28} selected={selected} />
        <span className="grow">
          <span style={{ display: 'block', fontWeight: 600 }}>{v?.name ?? 'All Vaults'}</span>
          <span className="muted small">{v ? `${vaultLabel(v)} · ${count(n)}` : count(n)}</span>
        </span>
        {selected ? <Check size={18} style={{ color: 'var(--accent-text)' }} /> : null}
      </button>
    )
  }
  const groups = vaultGroups(store)
  return (
    <Modal title="Vaults" onClose={onClose}>
      {groups.length > 1 ? <div className="group">{row(null)}</div> : null}
      {groups.map((g) => (
        <div key={g.org?.id ?? 'personal'} className="section" style={{ gap: 6 }}>
          <GroupHead org={g.org} split={groups.length > 1} />
          <div className="group">
            {groups.length > 1 ? null : row(null)}
            {g.vaults.map(row)}
          </div>
        </div>
      ))}
      <button className="group-row card" onClick={onManage}>
        <span className="ico"><Settings2 size={17} /></span>
        <span className="grow"><span style={{ display: 'block', fontWeight: 600 }}>Manage Vaults</span><span className="muted small">Create, rename or delete vaults</span></span>
        <ChevronRight size={18} className="muted" />
      </button>
    </Modal>
  )
}

export function VaultsModal({ onClose }: { onClose: () => void }) {
  const store = useStore()
  const [editing, setEditing] = useState<VaultInfo | { newIn: OrgInfo | null } | null>(null)
  const [sharing, setSharing] = useState<VaultInfo | null>(null)
  const [usage, setUsage] = useState<StorageUsage | null>(null)
  useEffect(() => { store.storageUsage().then(setUsage).catch(() => {}) }, [store])

  if (sharing) return <SharingModal vault={sharing} onClose={() => setSharing(null)} />
  if (editing) return <VaultEditModal vault={'newIn' in editing ? null : editing} org={'newIn' in editing ? editing.newIn : null} onClose={() => setEditing(null)} />
  const groups = vaultGroups(store)
  const pct = usage ? Math.min(100, (usage.used / usage.limit) * 100) : 0
  return (
    <Modal title="Vaults & File Storage" onClose={onClose}>
      {groups.map(({ org, vaults }) => (
      <div key={org?.id ?? 'personal'} className="section" style={{ gap: 6 }}>
      <GroupHead org={org} split={groups.length > 1} />
      <div className="group">
        {vaults.map((v) => (
          <div key={v.id} className="group-row" style={{ padding: 0, gap: 0 }}>
            <button className="group-row grow" onClick={() => setEditing(v)} disabled={!v.canRename}
              style={{ cursor: v.canRename ? 'pointer' : 'default', background: 'none', border: 0 }}>
              <VaultBadge icon={v.icon} size={28} />
              <span className="grow" style={{ textAlign: 'left' }}>
                <span style={{ display: 'block', fontWeight: 600 }}>{v.name}</span>
                <span className="muted small">{vaultLabel(v)} · {count(store.items.filter((i) => i.vaultId === v.id).length)}</span>
              </span>
              {v.canRename ? <ChevronRight size={18} className="muted" /> : null}
            </button>
            {v.kind === 'private' ? null : <button className="btn btn-secondary btn-sm" style={{ marginRight: 12, flex: 'none' }} onClick={() => setSharing(v)}
              aria-label={`Sharing for ${v.name}${v.invitesReady ? `, ${v.invitesReady} ready to share` : ''}`}>
              <Users size={15} />{v.canShare ? 'Share' : 'People'}
              {v.invitesReady ? <span className="badge accent" style={{ height: 18, padding: '0 6px', marginLeft: 4 }}>{v.invitesReady}</span> : null}
            </button>}
          </div>
        ))}
        {!org || (isManager(org.role) && !org.frozen && !org.problem) ? (
          <button className="add-row" onClick={() => setEditing({ newIn: org })}><span className="plus"><Plus size={15} /></span>{org ? 'New Work Vault' : 'New Vault'}</button>
        ) : null}
      </div>
      </div>
      ))}
      <div className="card" style={{ padding: 16 }}>
        <div className="row" style={{ marginBottom: 10 }}>
          <span className="grow" style={{ fontWeight: 600 }}>File storage</span>
          <span className="muted small">{usage ? `${formatBytes(usage.used)} of ${formatBytes(usage.limit)}` : <Spinner />}</span>
        </div>
        <div className="meter"><i style={{ width: `${pct}%`, background: pct > 90 ? 'var(--danger)' : 'var(--gradient)' }} /></div>
        <p className="hint" style={{ marginTop: 10 }}>Files in vaults you own count toward your storage. Each file can be up to {usage ? formatBytes(usage.max_file_size) : '25 MB'}.</p>
      </div>
    </Modal>
  )
}

export function VaultEditModal({ vault, org = null, onClose, onCreated }: { vault: VaultInfo | null; org?: OrgInfo | null; onClose: () => void; onCreated?: (id: string) => void }) {
  const store = useStore()
  const toast = useToast()
  const [name, setName] = useState(vault?.name ?? '')
  const [icon, setIcon] = useState(vault?.icon || 'vault')
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  const n = vault ? store.items.filter((i) => i.vaultId === vault.id).length : 0

  const save = async () => {
    setWorking(true); setError(null)
    try {
      if (vault) await store.updateVault(vault, name, icon)
      else { const id = await store.createVault(name, icon, org?.id ?? null); onCreated?.(id) }
      toast(vault ? 'Vault updated' : 'Vault created')
      onClose()
    } catch (e) { setError((e as Error).message); setWorking(false) }
  }

  if (deleting && vault) {
    return (
      <Confirm title={`Delete “${vault.name}”?`} danger action="Delete Vault" onClose={() => setDeleting(false)}
        message={<>This permanently deletes the vault and {n ? <b style={{ color: 'var(--text)' }}>{count(n)}</b> : 'everything'} in it, including attached files, for everyone it’s shared with. This can’t be undone.</>}
        onConfirm={async () => { await store.deleteVault(vault); toast('Vault deleted'); onClose() }} />
    )
  }

  return (
    <Modal title={vault ? 'Edit Vault' : org ? `New Vault at ${org.name}` : 'New Vault'} onClose={onClose} footer={<>
      {vault?.canDelete ? <Button variant="danger" onClick={() => setDeleting(true)} disabled={working} style={{ marginRight: 'auto' }}>Delete</Button> : null}
      <Button variant="secondary" onClick={onClose} disabled={working}>Cancel</Button>
      <Button onClick={save} working={working} disabled={!name.trim()}>{vault ? 'Save' : 'Create'}</Button>
    </>}>
      <div className="row" style={{ justifyContent: 'center', padding: '4px 0 8px' }}><VaultBadge icon={icon} size={36} selected /></div>
      <Field label="Name">
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Work" autoFocus maxLength={60}
          onKeyDown={(e) => { if (e.key === 'Enter' && name.trim()) void save() }} />
      </Field>
      <div>
        <span className="label">Icon</span>
        <div className="icon-grid">
          {VAULT_ICONS.map(({ name: n, icon: glyph }) => (
            <button key={n} type="button" aria-pressed={icon === n} aria-label={n} onClick={() => setIcon(n)}><Ph name={glyph} size={22} /></button>
          ))}
        </div>
      </div>
      {org ? <p className="hint">It belongs to {org.name}: its owners can open it, and only people in the organisation can be added.</p> : null}
      <ErrorText>{error}</ErrorText>
    </Modal>
  )
}

export function MoveItemModal({ item, onClose, onMoved }: { item: Item; onClose: () => void; onMoved: (i: Item) => void }) {
  const store = useStore()
  const [working, setWorking] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const targets = store.vaults.filter((v) => v.canEdit && v.id !== item.vaultId)
  const move = async (v: VaultInfo) => {
    setWorking(v.id); setError(null)
    try { onMoved(await store.move(item, v.id)) } catch (e) { setError((e as Error).message); setWorking(null) }
  }
  return (
    <Modal title="Move to Vault" onClose={onClose} dismissable={!working}>
      <p className="muted small">It’s re-encrypted with the other vault’s key. Its files go with it.</p>
      <div className="group">
        {targets.map((v) => (
          <button key={v.id} className="group-row" onClick={() => move(v)} disabled={!!working}>
            <VaultBadge icon={v.icon} size={28} />
            <span className="grow"><span style={{ display: 'block', fontWeight: 600 }}>{v.name}</span><span className="muted small">{v.orgId ? `${store.org(v.orgId)?.name ?? 'Work'} · ` : ''}{vaultLabel(v)}</span></span>
            {working === v.id ? <Spinner /> : <ChevronRight size={18} className="muted" />}
          </button>
        ))}
      </div>
      <ErrorText>{error}</ErrorText>
    </Modal>
  )
}
