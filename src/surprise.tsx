// Surprise protection in shared spaces, as the user sees it: a member never sees what is planned for their own person, so the member has to be
// linked to the person the others plan for. These are the pieces around that link: the note "X does not see this", the warning for a member
// who is not assigned to a person yet (or an unlinked person that looks like a member), the assign dialog and "invite for this person".
import { useState } from 'react'
import { Link2, Lock, TriangleAlert, UserPlus } from 'lucide-react'
import { api, errMsg } from './api'
import { useAuth } from './auth'
import { t } from './i18n'
import { joinNames, type Person } from './lib'
import { PersonSelect } from './pickers'
import { useStore } from './store'
import { Banner, Button, CopyField, Field, FormError, Modal } from './ui'

/** Persons that are not linked to anyone (the candidates a member can be assigned to) */
const unlinkedPersons = (persons: Person[]) => persons.filter((p) => !p.linked_user_id && !p.archived && !p.is_me)

/** Dismissed "not the same person" hints (per browser: a hint is only a suggestion) */
const IGNORED = 'wishy.matchIgnored'
const readIgnored = (): number[] => {
  try { return JSON.parse(localStorage.getItem(IGNORED) || '[]') as number[] } catch { return [] }
}
const writeIgnored = (ids: number[]) => {
  try { localStorage.setItem(IGNORED, JSON.stringify(ids)) } catch { /* private mode */ }
}

/**
 * Assigns a member to the person that already exists for them: the person is linked to the member's account and the person the member got
 * on joining is merged into it (everything planned for the existing person stays, and is hidden from the member from now on).
 * `member` = the member's own person (linked to the account); `person` = the existing person to preselect.
 */
export function AssignDialog({ member, person, onClose }: { member: Person; person?: Person | null; onClose: () => void }) {
  const { s, call } = useStore()
  const candidates = unlinkedPersons(s.persons)
  const [pick, setPick] = useState<number>(person && candidates.some((p) => p.id === person.id) ? person.id : candidates.find((p) => p.member_match === member.id)?.id ?? 0)
  const [busy, setBusy] = useState(false)
  const chosen = candidates.find((p) => p.id === pick)
  const assign = async () => {
    if (!chosen || !member.linked_user_id) return
    setBusy(true)
    try {
      if (await call('POST', `/api/persons/${chosen.id}/link`, { user_id: member.linked_user_id })) onClose()
    } finally { setBusy(false) }
  }
  const confirmNone = async () => {
    setBusy(true)
    try {
      if (await call('POST', `/api/persons/${member.id}/confirm`)) onClose()
    } finally { setBusy(false) }
  }
  return (
    <Modal
      compact
      title={t('spaces.surprise.assignTitle', { name: member.name })}
      onClose={onClose}
      footer={
        <>
          <span className="flex-1" />
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" icon={Link2} disabled={!chosen || busy} onClick={assign}>{t('spaces.surprise.assignConfirm')}</Button>
        </>
      }
    >
      <p className="text-sm text-muted">{t('spaces.surprise.assignText', { name: member.name })}</p>
      {candidates.length ? (
        <Field label={t('spaces.surprise.whichPerson', { name: member.name })}>
          <PersonSelect label={t('spaces.surprise.whichPerson', { name: member.name })} persons={candidates} value={pick} onChange={setPick} create={false} placeholder={t('spaces.surprise.choosePerson')} />
        </Field>
      ) : (
        <p className="text-sm">{t('spaces.surprise.noCandidates')}</p>
      )}
      {chosen && <p className="text-sm">{t('spaces.surprise.assignEffect', { person: chosen.name, name: member.name })}</p>}
      {member.needs_assignment ? <div><Button variant="link" disabled={busy} onClick={confirmNone}>{t('spaces.surprise.noOther')}</Button></div> : null}
    </Modal>
  )
}

/** Persistent warnings of the space: members without an assigned person, and persons that look like a member but are not linked */
export function MemberWarnings() {
  const { s } = useStore()
  const [assign, setAssign] = useState<{ member: Person; person?: Person } | null>(null)
  const [ignored, setIgnored] = useState(readIgnored)
  const manage = s.permissions.manage_persons
  const byId = new Map(s.persons.map((p) => [p.id, p]))
  const flagged = s.persons.filter((p) => p.needs_assignment && !p.is_me)
  const flaggedIds = new Set(flagged.map((p) => p.id))
  const hints = s.persons.filter((p) => p.member_match && !flaggedIds.has(p.member_match) && !ignored.includes(p.id) && !p.archived && byId.has(p.member_match))
  // Only people who can plan or manage persons need the warning (without either, they cannot do anything about it or with it)
  if (!manage && !s.permissions.manage_gifts) return null
  if (!flagged.length && !hints.length) return null
  const ignore = (id: number) => { const next = [...ignored, id]; writeIgnored(next); setIgnored(next) }
  return (
    <div className="mx-auto max-w-[1120px] px-4 md:px-10 mt-4 flex flex-col gap-2">
      {flagged.map((m) => {
        const like = s.persons.find((p) => p.member_match === m.id)
        return (
          <Banner key={`m${m.id}`} tone="warn" icon={TriangleAlert} action={manage ? <Button size="sm" onClick={() => setAssign({ member: m, person: like })}>{t('spaces.surprise.assign')}</Button> : undefined}>
            {t('spaces.surprise.unassigned', { name: m.name })}
          </Banner>
        )
      })}
      {hints.map((p) => {
        const m = byId.get(p.member_match as number) as Person
        return (
          <Banner key={`h${p.id}`} tone="warn" icon={TriangleAlert} action={manage ? (
            <span className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => setAssign({ member: m, person: p })}>{t('spaces.surprise.assign')}</Button>
              <Button size="sm" variant="ghost" onClick={() => ignore(p.id)}>{t('spaces.surprise.notSame')}</Button>
            </span>
          ) : undefined}>
            {t('spaces.surprise.lookalike', { person: p.name, name: m.name })}
          </Banner>
        )
      })}
      {assign && <AssignDialog member={assign.member} person={assign.person} onClose={() => setAssign(null)} />}
    </div>
  )
}

/**
 * Note under a planning field for the given persons: members never see what is planned for them ("Surprise: X does not see this"); an unlinked
 * person that looks like a member gets the warning instead, because for that person nothing is hidden.
 */
export function SurpriseHint({ ids }: { ids: number[] }) {
  const { s } = useStore()
  const [assign, setAssign] = useState<{ member: Person; person: Person } | null>(null)
  const persons = ids.map((id) => s.persons.find((p) => p.id === id)).filter((p): p is Person => !!p)
  const members = persons.filter((p) => p.is_member && !p.is_me)
  const lookalikes = persons.filter((p) => p.member_match && s.persons.some((q) => q.id === p.member_match))
  if (!members.length && !lookalikes.length) return null
  return (
    <div className="flex flex-col gap-1.5">
      {members.length > 0 && <p className="meta flex items-center gap-2"><Lock size={15} className="shrink-0" />{t('spaces.surprise.hidden', { name: joinNames(members.map((p) => p.name)) })}</p>}
      {lookalikes.map((p) => {
        const m = s.persons.find((q) => q.id === p.member_match) as Person
        return (
          <p key={p.id} className="meta flex flex-wrap items-center gap-x-2 gap-y-1 text-warn">
            <TriangleAlert size={15} className="shrink-0" />
            <span className="min-w-0">{t('spaces.surprise.lookalikeShort', { person: p.name, name: m.name })}</span>
            {s.permissions.manage_persons && <Button variant="link" className="!text-inherit underline underline-offset-2" onClick={() => setAssign({ member: m, person: p })}>{t('spaces.surprise.assign')}</Button>}
          </p>
        )
      })}
      {assign && <AssignDialog member={assign.member} person={assign.person} onClose={() => setAssign(null)} />}
    </div>
  )
}

/** The note on the page of a person: lock for a member, warning for an unassigned member or a look-alike */
export function PersonSurprise({ p }: { p: Person }) {
  const { s } = useStore()
  const [assign, setAssign] = useState<Person | null>(null)
  const manage = s.permissions.manage_persons
  const m = p.member_match ? s.persons.find((q) => q.id === p.member_match) : undefined
  return (
    <>
      {p.is_member ? <p className="meta flex items-center gap-2 -mb-4"><Lock size={15} className="shrink-0" />{t('give.detail.surprise', { name: p.name })}</p> : null}
      {p.needs_assignment ? (
        <Banner tone="warn" icon={TriangleAlert} action={manage ? <Button size="sm" onClick={() => setAssign(p)}>{t('spaces.surprise.assign')}</Button> : undefined}>
          {t('spaces.surprise.unassigned', { name: p.name })}
        </Banner>
      ) : null}
      {m ? (
        <Banner tone="warn" icon={TriangleAlert} action={manage ? <Button size="sm" onClick={() => setAssign(m)}>{t('spaces.surprise.assign')}</Button> : undefined}>
          {t('spaces.surprise.lookalikeOnPerson', { person: p.name, name: m.name })}
        </Banner>
      ) : null}
      {assign && <AssignDialog member={assign} person={assign.id === p.id ? undefined : p} onClose={() => setAssign(null)} />}
    </>
  )
}

/** "Invite {person}": makes an invitation link that links the new member to this existing person */
export function InvitePersonDialog({ person, onClose }: { person: Person; onClose: () => void }) {
  const { s } = useStore()
  const [url, setUrl] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const create = async () => {
    setBusy(true)
    setError('')
    try {
      setUrl((await api<{ full_url: string }>('POST', `/api/spaces/${s.space_id}/invites`, { person_id: person.id })).full_url)
    } catch (e) {
      setError(errMsg(e))
    } finally { setBusy(false) }
  }
  return (
    <Modal compact title={t('spaces.surprise.inviteTitle', { name: person.name })} onClose={onClose} footer={<><span className="flex-1" /><Button onClick={onClose}>{t('common.done')}</Button></>}>
      <p className="text-sm text-muted">{t('spaces.surprise.inviteText', { name: person.name })}</p>
      {url ? <CopyField label={t('spaces.inviteLink')} value={url} /> : <Button icon={UserPlus} disabled={busy} onClick={create}>{t('spaces.inviteCreate')}</Button>}
      <FormError>{error}</FormError>
    </Modal>
  )
}
