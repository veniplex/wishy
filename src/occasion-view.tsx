/** Occasion planning page (`/calendar/:id`): progress and budget, one compact row per participant, a shopping list across everyone, who takes part, and the persons left out. */
import { useState, type ReactNode } from 'react'
import { CalendarHeart, ChevronDown, CircleCheck, Lightbulb, MessageCircle, Pencil, Plus, ShoppingBasket, Users } from 'lucide-react'
import { Navigate, useParams } from 'react-router-dom'
import { useRelationshipTypes, useStore } from './store'
import { t } from './i18n'
import { costFor, countdown, daysUntil, fmtDate, joinNames, sum, type Gift, type Occasion } from './lib'
import { Avatar, Badge, Button, Card, Chip, EmptyState, IconButton, List, Modal, Money, Page, PageHeader, PillTabs, Progress, Row, Section, Stat, Stats, ToggleLink } from './ui'
import { Checkbox } from './controls'
import { ExternalIcon, GiftRow, StatusBadge, giftFromIdea, rich, useOccasionStats } from './components'
import { SurpriseHint } from './surprise'
import { LeaveMenu, PlanBlock, plannedGifts, useLeaveOut } from './plan-parts'

export function OccasionDetail() {
  const { occasionId: id } = useParams()
  const { occasion } = useStore()
  const o = occasion(Number(id))
  if (o && o.id !== Number(id)) return <Navigate to={`/calendar/${o.id}`} replace /> // created offline, synced meanwhile
  if (!o) return <Page><EmptyState icon={CalendarHeart} action={<Button size="sm" to="/calendar">{t('calendar.backToList')}</Button>}>{t('calendar.notFound')}</EmptyState></Page>
  return <OccasionView key={o.id} oid={o.id} />
}

/** One participant as a compact row: status and sum at a glance, a one-tap "Plan" button, tap on the name expands gifts and idea suggestions */
function PersonRow({ o, pid, expanded, onToggle }: { o: Occasion; pid: number; expanded: boolean; onToggle: () => void }) {
  const { s, me, person, open, itemState } = useStore()
  const { can, leave } = useLeaveOut()
  const relTypes = useRelationshipTypes()
  const p = person(pid)!
  const gifts = s.gifts.filter((g) => g.occasion_id === o.id && g.recipient_ids.includes(pid))
  const planned = plannedGifts(gifts)
  const total = sum(planned.map((g) => costFor(g, me?.id ?? null)))
  // Ideas meant for this occasion first, then the other open ones of the person
  const suggestions = s.items
    .filter((i) => i.person_id === pid && itemState(i) === 'open' && (!i.occasion_id || i.occasion_id === o.id))
    .sort((a, b) => Number(b.occasion_id === o.id) - Number(a.occasion_id === o.id) || b.priority - a.priority)
    .slice(0, 3)
  const canGift = s.permissions.manage_gifts
  const plan = () => open({ type: 'gift', initial: { recipient_ids: [pid], occasion_id: o.id } })
  const rel = relTypes.labelOf(p.relationship)
  return (
    <>
      <Row
        lead={<Avatar p={p} size={44} />}
        title={p.name}
        onClick={onToggle}
        expanded={expanded}
        meta={planned.length
          ? <span className="text-ok">{s.permissions.view_expenses && total > 0 ? rich('calendar.plan.sum', { amount: <Money n={total} /> }, { count: planned.length }) : t('calendar.plan.gifts', { count: planned.length })}</span>
          : <span className="text-warn">{t('calendar.plan.nothing')}</span>}
        actions={<>
          {canGift && <Button size="sm" icon={Plus} aria-label={t('calendar.plan.quickAria', { name: p.name })} onClick={plan}>{t('calendar.plan.quick')}</Button>}
          <IconButton icon={ChevronDown} size="sm" label={t('calendar.plan.toggleAria', { name: p.name })} aria-expanded={expanded} className={expanded ? '[&>svg]:rotate-180' : ''} onClick={onToggle} />
        </>}
      />
      {expanded && (
        <div className="bg-hover/40 border-t border-line">
          {rel && <div className="meta px-5 pt-3">{rel}</div>}
          {canGift && (p.is_member || p.member_match) && <div className="px-5 pt-3"><SurpriseHint ids={[pid]} /></div>}
          {gifts.length > 0 && <div className="list-bare">{gifts.map((g) => <GiftRow key={g.id} g={g} hideOccasion detail except={pid} />)}</div>}
          {suggestions.length > 0 && canGift && (
            <div className="px-5 py-3 flex flex-wrap gap-1.5">
              {suggestions.map((i) => (
                <Chip key={i.id} className="max-w-full" title={t('give.item.planTitle')} onClick={() => open({ type: 'gift', initial: { ...giftFromIdea(i), occasion_id: o.id } })}>
                  {i.mentioned ? <MessageCircle size={12} className="shrink-0" /> : <Lightbulb size={12} className="shrink-0" />}
                  <span className="truncate">{i.title}</span>
                  {i.price != null && <Money n={i.price} currency={i.currency} tone="muted" className="shrink-0" />}
                </Chip>
              ))}
            </div>
          )}
          <div className="px-5 py-3 flex flex-wrap items-center gap-2">
            {canGift && <Button size="sm" icon={Lightbulb} onClick={() => open({ type: 'item', initial: { person_id: pid, occasion_id: o.id } })}>{t('give.detail.newIdea')}</Button>}
            <Button size="sm" variant="ghost" to={`/gifting/${pid}`}>{t('calendar.plan.profile')}</Button>
            {can && <span className="ml-auto"><LeaveMenu label={t('calendar.plan.leave', { name: p.name })} onLeave={() => void leave(o, pid)} /></span>}
          </div>
        </div>
      )}
    </>
  )
}

/** Shopping list across all people of the occasion: what is still to get, what is already there; the checkbox marks a gift as got */
function ShoppingList({ gifts }: { gifts: Gift[] }) {
  const { s, me, person, call, open } = useStore()
  const live = gifts.filter((g) => g.status !== 'returned')
  const todo = live.filter((g) => g.status === 'planned')
  const got = live.filter((g) => g.status !== 'planned')
  const can = s.permissions.manage_gifts
  const mine = (list: Gift[]) => sum(list.map((g) => costFor(g, me?.id ?? null)))
  const total = (list: Gift[]) => sum(list.map((g) => g.price ?? 0))
  // Whole price of what is still open, plus the viewer's own share of it when they pay for some of it
  const todoNote = () => {
    const all = total(todo), own = mine(todo)
    return all > 0 ? rich(own > 0 && Math.abs(own - all) > 0.005 ? 'calendar.shop.totalMine' : 'calendar.shop.total', { amount: <Money n={all} />, mine: <Money n={own} /> }) : undefined
  }
  if (!live.length) return <EmptyState icon={ShoppingBasket}>{t('calendar.shop.empty')}</EmptyState>
  const group = (title: string, list: Gift[], note?: ReactNode) => list.length > 0 && (
    <section>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 mb-2">
        <h2 className="h3 text-lg">{title} <span className="meta">{list.length}</span></h2>
        {note && <span className="meta">{note}</span>}
      </div>
      <List>
        {list.map((g) => {
          const names = g.recipient_ids.map(person).filter(Boolean).map((p) => p!.name)
          return (
            <Row
              key={g.id}
              dim={g.status !== 'planned'}
              lead={<span className="row-above block"><Checkbox checked={g.status !== 'planned'} disabled={!can} onChange={(v) => void call('POST', `/api/gifts/${g.id}/status`, { status: v ? 'delivered' : 'planned' })}><span className="sr-only">{t('calendar.shop.mark', { title: g.title })}</span></Checkbox></span>}
              title={g.title}
              onClick={() => open({ type: 'gift-detail', initial: g })}
              titleSuffix={g.url ? <ExternalIcon url={g.url} /> : undefined}
              meta={[names.length ? t('gifts.for', { names: joinNames(names) }) : t('gifts.noRecipient'), g.shop].filter(Boolean).join(' · ')}
              trailing={<>{g.price != null && <Money n={g.price} strong />}<StatusBadge g={g} /></>}
            />
          )
        })}
      </List>
    </section>
  )
  return (
    <div className="space-y-6">
      {group(t('calendar.shop.todo'), todo, s.permissions.view_expenses && todo.length > 0 ? todoNote() : undefined)}
      {group(t('calendar.shop.done'), got)}
    </div>
  )
}

/** Sheet to choose who takes part: one checkbox per person, applied immediately */
function ParticipantsSheet({ oid, onClose }: { oid: number; onClose: () => void }) {
  const { occasion, activePersons } = useStore()
  const { leave, include } = useLeaveOut()
  const o = occasion(oid)!
  const people = activePersons.filter((p) => !p.is_me)
  const on = new Set(o.person_ids)
  return (
    <Modal compact title={t('calendar.plan.manage.title')} onClose={onClose} footer={<><span className="meta">{t('calendar.plan.manage.count', { count: people.filter((p) => on.has(p.id)).length })}</span><span className="flex-1" /><Button variant="primary" onClick={onClose}>{t('common.done')}</Button></>}>
      <p className="text-sm text-muted">{t('calendar.plan.manage.hint')}</p>
      {people.length ? (
        <div className="flex flex-col">
          {people.map((p) => (
            <div key={p.id} className="flex items-center gap-3 min-w-0">
              <Avatar p={p} size={32} />
              <Checkbox className="flex-1 min-w-0" checked={on.has(p.id)} onChange={(v) => void (v ? include(o, p.id) : leave(o, p.id))}><span className="truncate block">{p.name}</span></Checkbox>
            </div>
          ))}
        </div>
      ) : <p className="meta">{t('calendar.plan.manage.none')}</p>}
    </Modal>
  )
}

function LeftOut({ o, ids }: { o: Occasion; ids: number[] }) {
  const { s, person } = useStore()
  const { can, include } = useLeaveOut()
  const [open, setOpen] = useState(false)
  if (!ids.length) return null
  const label = t('calendar.plan.leftOut', { count: ids.length })
  return (
    <div className="space-y-3">
      <ToggleLink chevron className="text-muted" on={open} onToggle={() => setOpen(!open)} labelOn={label} labelOff={label} />
      {open && (
        <div className="flex flex-col gap-4">
          {ids.map((pid) => (
            <PlanBlock
              key={pid}
              dim
              lead={<Avatar p={person(pid)} size={44} />}
              title={person(pid)?.name}
              to={`/gifting/${pid}`}
              status={<Badge>{t('calendar.plan.leftOutBadge')}</Badge>}
              menu={can && <Button size="sm" onClick={() => void include(o, pid)}>{t('calendar.plan.include')}</Button>}
            >
              {s.gifts.filter((g) => g.occasion_id === o.id && g.recipient_ids.includes(pid)).map((g) => <GiftRow key={g.id} g={g} hideOccasion detail except={pid} />)}
            </PlanBlock>
          ))}
        </div>
      )}
    </div>
  )
}

type PlanView = 'people' | 'shop'

function OccasionView({ oid }: { oid: number }) {
  const { s, occasion, occasionTitle, open, person } = useStore()
  const o = occasion(oid)!
  const st = useOccasionStats(o)
  const days = daysUntil(o.date, s.today)
  const leftOut = o.excluded_ids.filter((id) => person(id))
  const [view, setView] = useState<PlanView>('people')
  const [onlyOpen, setOnlyOpen] = useState(false)
  const [expanded, setExpanded] = useState<number[]>([])
  const [choosing, setChoosing] = useState(false)
  // Gifts of persons who are neither taking part nor left out (or of nobody)
  const known = new Set([...st.people, ...leftOut])
  const other = st.gifts.filter((g) => !g.recipient_ids.some((id) => known.has(id)))
  const birthday = o.type === 'birthday'
  const covered = st.people.length - st.missing.length
  // Open persons first, so "who still needs something" is always at the top
  const people = [...st.people].sort((a, b) => Number(st.missing.includes(b)) - Number(st.missing.includes(a)))
  const shown = onlyOpen ? people.filter((id) => st.missing.includes(id)) : people
  const toggle = (id: number) => setExpanded((e) => (e.includes(id) ? e.filter((x) => x !== id) : [...e, id]))
  const canChoose = s.permissions.manage_occasions && !birthday
  return (
    <Page>
      <PageHeader
        back={{ to: '/calendar', label: t('calendar.title') }}
        title={occasionTitle(o)}
        sub={<>{fmtDate(o.date)} · {countdown(days)}{o.recurring || birthday ? ` · ${t('calendar.yearly')}` : ''}{!birthday && ` · ${t(o.audience === 'all' ? 'calendar.audience.all' : 'calendar.audience.selected')}`}</>}
        actions={
          <>
            {s.permissions.manage_occasions && <IconButton icon={Pencil} label={t('calendar.edit')} onClick={() => open({ type: 'occasion', initial: o })} />}
            {s.permissions.manage_gifts && <Button variant="primary" icon={Plus} onClick={() => open({ type: 'gift', initial: { occasion_id: o.id } })}>{t('calendar.planGift')}</Button>}
          </>
        }
      />
      {o.notes && <Card><div className="label">{t('calendar.notes')}</div><p className="text-sm whitespace-pre-wrap">{o.notes}</p></Card>}

      <Stats>
        {s.permissions.view_expenses && (
          <Stat label={t('calendar.stat.mine')} value={<Money n={st.mine} />} sub={o.budget ? rich('calendar.stat.ofBudget', { amount: <Money n={o.budget} /> }) : t('calendar.stat.noBudget')}>
            <Progress value={st.mine} max={o.budget} />
          </Stat>
        )}
        <Stat label={t('calendar.stat.covered')} value={`${covered} / ${st.people.length}`} sub={t('calendar.stat.coveredSub')}>
          <Progress value={covered} max={st.people.length || 1} />
        </Stat>
      </Stats>

      {!birthday && <p className="meta -mt-2">{t('calendar.plan.hint', { name: occasionTitle(o, false) })}</p>}

      <div className="flex flex-wrap items-center gap-3">
        <div className="max-w-sm flex-1 basis-56">
          <PillTabs<PlanView> label={t('calendar.plan.tabs')} value={view} onChange={setView} items={[{ value: 'people', label: t('calendar.plan.tab.people') }, { value: 'shop', label: `${t('calendar.plan.tab.shop')} (${st.gifts.filter((g) => g.status !== 'returned').length})` }]} />
        </div>
        {view === 'people' && st.missing.length > 0 && <Chip on={onlyOpen} onClick={() => setOnlyOpen(!onlyOpen)}>{t('calendar.plan.onlyOpen', { count: st.missing.length })}</Chip>}
        {view === 'people' && canChoose && <Button size="sm" icon={Users} className="sm:ml-auto" onClick={() => setChoosing(true)}>{t('calendar.plan.manage')}</Button>}
      </div>

      {view === 'shop' ? <ShoppingList gifts={st.gifts} /> : (
        <>
          {st.people.length ? (
            <List empty={<EmptyState icon={CircleCheck}>{t('calendar.plan.allDone')}</EmptyState>}>
              {shown.map((pid) => <PersonRow key={pid} o={o} pid={pid} expanded={expanded.includes(pid)} onToggle={() => toggle(pid)} />)}
            </List>
          ) : (
            <EmptyState icon={Users} action={canChoose ? <Button size="sm" onClick={() => setChoosing(true)}>{t('calendar.plan.manage')}</Button> : undefined}>{t('calendar.who.empty')}</EmptyState>
          )}

          {other.length > 0 && (
            <Section title={t('calendar.other.title')}>
              <p className="meta -mt-1">{t('calendar.other.hint')}</p>
              <List>{other.map((g) => <GiftRow key={g.id} g={g} hideOccasion detail />)}</List>
            </Section>
          )}

          <LeftOut o={o} ids={leftOut} />
        </>
      )}
      {choosing && <ParticipantsSheet oid={o.id} onClose={() => setChoosing(false)} />}
    </Page>
  )
}
