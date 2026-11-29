// Surprise protection in shared spaces: what is planned FOR a member (ideas, gifts, notes, budgets, occasion budget, images, audit entries)
// must never reach that member. Covers the reported case (a person the owner already had is not linked to the member who joins: plans
// leak), invitations FOR a person, the "assign" flow (link + merge), self-linking abuse, a leak audit of every route that can carry
// plans (state, details by id, events, writes by id, export, API v1, AI, images, audit log, offline replies), several members, leaving
// and rejoining, import, and the schema 6 migration.
import { DatabaseSync } from 'node:sqlite'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const DATA = path.join(os.tmpdir(), 'wl-surprise-' + Date.now())
const MIG_DATA = path.join(os.tmpdir(), 'wl-surprise-mig-' + Date.now())
const AI_LOG = path.join(os.tmpdir(), 'wl-surprise-ai-' + Date.now() + '.log')
const PORT = Number(process.env.SMOKE_PORT) || 3711
const BASE = `http://127.0.0.1:${PORT}`
fs.mkdirSync(DATA, { recursive: true })
fs.mkdirSync(MIG_DATA, { recursive: true })

let server
const start = (dataDir = DATA, extra = {}) => new Promise((resolve, reject) => {
  server = spawn('node', ['server/index.js'], { cwd: ROOT, env: { ...process.env, DATA_DIR: dataDir, PORT: String(PORT), PREVIEW_BROWSER: 'off', AI_TEST_MOCK: '1', AI_MOCK_LOG: AI_LOG, ...extra } })
  let out = ''
  server.stdout.on('data', (d) => { out += d; if (out.includes('is running')) resolve() })
  server.stderr.on('data', (d) => process.stderr.write('[srv] ' + d))
  server.on('exit', (c) => reject(new Error('server exit ' + c)))
})
const stop = () => new Promise((r) => { server.removeAllListeners('exit'); server.on('exit', r); server.kill() })

class Client {
  constructor() { this.cookies = {}; this.space = null }
  async req(method, url, body, headers = {}) {
    const h = { ...headers }
    if (body !== undefined) h['Content-Type'] = 'application/json'
    else if (method !== 'GET') h['X-Requested-With'] = 'x'
    if (this.space && !h['X-Space']) h['X-Space'] = String(this.space)
    const ck = Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join('; ')
    if (ck) h.Cookie = ck
    const res = await fetch(BASE + url, { method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined, redirect: 'manual' })
    for (const c of res.headers.getSetCookie()) {
      const [kv] = c.split(';')
      const i = kv.indexOf('=')
      if (/Max-Age=0/i.test(c)) delete this.cookies[kv.slice(0, i)]; else this.cookies[kv.slice(0, i)] = kv.slice(i + 1)
    }
    const raw = await res.arrayBuffer()
    let data = null
    try { data = JSON.parse(Buffer.from(raw).toString('utf8')) } catch {}
    return { status: res.status, data, bytes: raw.byteLength, headers: res.headers }
  }
  get(u, h) { return this.req('GET', u, undefined, h) }
  post(u, b = {}, h) { return this.req('POST', u, b, h) }
  put(u, b = {}, h) { return this.req('PUT', u, b, h) }
  del(u, h) { return this.req('DELETE', u, undefined, h) }
}

let pass = 0, failN = 0
const results = []
const t = (name, cond, extra) => {
  if (cond) pass++
  else { failN++; results.push('FAIL ' + name + (extra !== undefined ? ' -> ' + JSON.stringify(extra).slice(0, 600) : '')) }
}
const code = (r, status, c) => r.status === status && r.data?.code === c
const rawDb = () => new DatabaseSync(path.join(DATA, 'wishlist.db'), { timeout: 5000 })
// What was planned for Laura (Dan's plans are hers to see)
const LS = ['SECRET-IDEA', 'SECRET-GIFT', 'SECRET-NOTE', 'SECRET-OCC-NOTE', 'GONE-GIFT', 'IMG-']
const has = (data, ...needles) => needles.filter((n) => JSON.stringify(data).includes(n))

async function main() {
  const A = new Client(), L = new Client(), C = new Client(), D = new Client()
  await start()
  let r = await A.post('/api/auth/setup', { name: 'Anna', email: 'anna@example.com', password: 'secret123' })
  t('setup Anna (admin)', r.status === 200, r)
  const annaUid = r.data.user.id
  const reg = async (c, name, email) => {
    const inv = await A.post('/api/admin/invites', {})
    const x = await c.post('/api/auth/register', { name, email, password: 'secret456', invite: inv.data.url.split('=')[1] })
    t('register ' + name, x.status === 200, x)
    return x.data.user.id
  }
  const lauraUid = await reg(L, 'Laura', 'laura@example.com')
  const carlUid = await reg(C, 'Carl', 'carl@example.com')
  const danUid = await reg(D, 'Dan', 'dan@example.com')

  r = await A.post('/api/spaces', { name: 'Home' })
  const home = r.data.spaces.find((s) => s.name === 'Home')
  A.space = L.space = C.space = D.space = home.id
  const st = async (c = A) => (await c.get('/api/state')).data
  const inviteTok = async (body) => (await A.post(`/api/spaces/${home.id}/invites`, body)).data
  const join = async (c, body) => {
    const inv = await inviteTok(body)
    const x = await c.post(`/api/invites/${inv.token}/accept`)
    return { inv, x }
  }
  const mkPerson = async (c, b) => (await c.post('/api/persons', b)).data.persons.find((p) => p.name === b.name && !p.linked_user_id)
  const gift = async (c, b) => {
    const x = await c.post('/api/gifts', b)
    return { r: x, g: x.data?.gifts?.find((g) => g.title === b.title) }
  }
  const idea = async (c, b) => {
    const x = await c.post('/api/items', b)
    return { r: x, i: x.data?.items?.find((i) => i.title === b.title) }
  }

  // ================= Invitation FOR a person (Carl) =================
  const carlP = await mkPerson(A, { name: 'Carl', birthday: '1990-04-04' })
  t('invitations need no person: without one the response says so', (await inviteTok({})).person_id === null)
  r = await A.post(`/api/spaces/${home.id}/invites`, { person_id: 999999 })
  t('invitation for an unknown person -> 404', code(r, 404, 'person_not_found'), r.data)
  const stA0 = await st()
  const myP = stA0.persons.find((p) => p.is_me)
  r = await A.post(`/api/spaces/${home.id}/invites`, { person_id: myP.id })
  t('invitation for an already linked person -> 400', code(r, 400, 'person_already_linked'), r.data)
  const other = (await A.post('/api/spaces', { name: 'Other' })).data.spaces.find((s) => s.name === 'Other')
  const otherP = (await A.post('/api/persons', { name: 'Foreign' }, { 'X-Space': String(other.id) })).data.persons.find((p) => p.name === 'Foreign')
  r = await A.post(`/api/spaces/${home.id}/invites`, { person_id: otherP.id })
  t('invitation for a person of another space -> 404', code(r, 404, 'person_not_found'), r.data)
  const invC = await inviteTok({ person_id: carlP.id })
  r = await fetch(BASE + `/api/invites/${invC.token}`).then(async (x) => ({ status: x.status, data: await x.json() }))
  t('invite preview names the person it is for', r.status === 200 && r.data.person_name === 'Carl', r.data)
  r = await C.post(`/api/invites/${invC.token}/accept`)
  t('Carl accepts the invitation made for his person', r.status === 200, r)
  let s = await st()
  const carls = s.persons.filter((p) => p.name === 'Carl')
  t('Carl: no second person was created, the invited person is linked', carls.length === 1 && carls[0].id === carlP.id && carls[0].linked_user_id === carlUid && carls[0].is_member === 1 && carls[0].needs_assignment === 0, carls)
  t('birthday etc. of the invited person are kept', carls[0].birthday === '1990-04-04')
  r = await D.post(`/api/invites/${invC.token}/accept`)
  t('an invitation for a person works once', code(r, 404, 'invite_invalid'), r.data)
  r = await C.post(`/api/spaces/${home.id}/invites`, { person_id: carlP.id })
  t('a member without invite_members cannot invite', code(r, 403, 'permission_denied'), r.data)

  // ================= Reproduction: Laura joins, Anna has already planned for "Laura" =================
  const lauraP = await mkPerson(A, { name: 'Laura' }) // no email: nothing to adopt by
  await A.put(`/api/persons/${lauraP.id}`, { notes: 'SECRET-NOTE', yearly_budget: 123, birthday: '1992-07-07' })
  const ideaL = (await idea(A, { person_id: lauraP.id, title: 'SECRET-IDEA', price: 5 })).i
  const giftL = (await gift(A, { title: 'SECRET-GIFT', recipient_ids: [lauraP.id], price: 77 })).g
  const giftLC = (await gift(A, { title: 'SECRET-GIFT-MULTI', recipient_ids: [lauraP.id, carlP.id], price: 20 })).g
  ;({ x: r } = await join(L, {}))
  t('Laura joins with a plain invitation', r.status === 200, r)
  s = await st(L)
  t('ROOT CAUSE: Laura joined without a match, so the plans for the unlinked "Laura" person are open to her until someone assigns her',
    has(s, 'SECRET-IDEA', 'SECRET-GIFT', 'SECRET-NOTE').length === 3, has(s, 'SECRET-IDEA', 'SECRET-GIFT', 'SECRET-NOTE'))
  s = await st(A)
  const lauraAuto = s.persons.find((p) => p.linked_user_id === lauraUid)
  const lauraOld = s.persons.find((p) => p.id === lauraP.id)
  t('nothing is guessed: a new person is created for Laura and marked for assignment', lauraAuto && lauraAuto.id !== lauraP.id && lauraAuto.needs_assignment === 1 && lauraAuto.is_member === 1, lauraAuto)
  t('the unlinked person with the same name points at the member', lauraOld.linked_user_id === null && lauraOld.member_match === lauraAuto.id && lauraOld.is_member === 0 && lauraOld.needs_assignment === 0, lauraOld)
  t('Laura herself is not told (her own person carries no flag)', (await st(L)).persons.find((p) => p.is_me).needs_assignment === 0)
  t('Carl sees the flag as well (informational), Carl has none himself', (await st(C)).persons.find((p) => p.id === lauraAuto.id)?.needs_assignment === 1 && (await st(C)).persons.find((p) => p.is_me).needs_assignment === 0)

  // A member who matches an existing person by email address is adopted (as before); the hint covers a person added AFTER the member joined
  const preDani = await mkPerson(A, { name: 'Dani', email: 'DAN@example.com' })
  await join(D, {})
  s = await st(A)
  t('a person with the email address of the joining member is adopted (no second person, no flag)', s.persons.find((p) => p.id === preDani.id).linked_user_id === danUid && s.persons.find((p) => p.id === preDani.id).needs_assignment === 0, s.persons.find((p) => p.id === preDani.id))
  const lateDan = await mkPerson(A, { name: 'Daniel', email: 'dan@example.com' })
  s = await st(A)
  t('a person added later with the email address of a member is pointed out (hint, no automatic link)', s.persons.find((p) => p.id === lateDan.id).member_match === preDani.id && s.persons.find((p) => p.id === lateDan.id).linked_user_id === null, s.persons.find((p) => p.id === lateDan.id))
  t('Dan sees no hint for the person that would be his own', (await st(D)).persons.find((p) => p.id === lateDan.id)?.member_match === null)
  r = await A.post(`/api/persons/${preDani.id}/confirm`)
  t('confirming a person that needs no assignment is harmless', r.status === 200)
  r = await L.post(`/api/persons/${lauraAuto.id}/confirm`)
  t('a member cannot confirm their own person', code(r, 403, 'own_person'), r.data)
  r = await A.del(`/api/persons/${lateDan.id}`)
  t('(cleanup) the hint person can be deleted', r.status === 200)

  // ----- Self-assignment abuse -----
  r = await L.post(`/api/persons/${lauraP.id}/link`, { user_id: lauraUid })
  t('a member cannot pick their own person (link)', code(r, 400, 'link_self'), r.data)
  r = await L.put(`/api/persons/${lauraP.id}`, { linked_user_id: lauraUid })
  t('a member cannot pick their own person (PUT)', code(r, 400, 'link_self'), r.data)
  r = await L.post(`/api/persons/${lauraAuto.id}/unlink`)
  t('a member cannot unlink their own person', code(r, 400, 'member_person_unlink'), r.data)
  r = await L.put(`/api/persons/${lauraAuto.id}`, { linked_user_id: null })
  t('a member cannot unlink through PUT either', code(r, 400, 'member_person_unlink'), r.data)
  r = await L.del(`/api/persons/${lauraAuto.id}`)
  t('a member cannot delete their own person', code(r, 400, 'member_person_delete'), r.data)
  const other2 = await mkPerson(L, { name: 'Somebody' })
  r = await L.post(`/api/persons/${other2.id}/link`, { user_id: lauraUid })
  t('a member cannot claim another person for themselves', code(r, 400, 'link_self'), r.data)
  // ================= Assign: link the person the owner already had to the member (merges the automatic one) =================
  await A.put(`/api/persons/${carlP.id}`, { notes: 'note about Carl' }) // control: notes about others stay visible
  const preBefore = (await st(A)).persons.filter((p) => p.name === 'Laura').length
  t('before assigning there are two Laura persons', preBefore === 2, preBefore)
  r = await A.post(`/api/persons/${lauraP.id}/link`, { user_id: lauraUid })
  t('assign: link the existing person to the member', r.status === 200, r.data)
  s = await st(A)
  const lauras = s.persons.filter((p) => p.name === 'Laura')
  t('assign: one Laura person remains, linked, the old one (name, notes, plans) survives', lauras.length === 1 && lauras[0].id === lauraP.id && lauras[0].linked_user_id === lauraUid && lauras[0].is_member === 1 && lauras[0].needs_assignment === 0 && lauras[0].notes === 'SECRET-NOTE', lauras)
  t('assign: the plans stay attached', s.gifts.some((g) => g.id === giftL.id && g.recipient_ids.includes(lauraP.id)) && s.items.some((i) => i.id === ideaL.id))
  t('assign: the email of the account filled the empty field', lauras[0].email === 'laura@example.com', lauras[0].email)
  s = await st(L)
  t('assign: Laura now sees nothing of the plans, notes or budget made for her', has(s, 'SECRET-IDEA', 'SECRET-GIFT', 'SECRET-NOTE').length === 0 && !s.gifts.some((g) => [giftL.id, giftLC.id].includes(g.id)) && !s.items.some((i) => i.id === ideaL.id), has(s, 'SECRET-IDEA', 'SECRET-GIFT', 'SECRET-NOTE'))
  const meL = s.persons.find((p) => p.is_me)
  t('assign: her person is the one with her name and without notes/budget', meL.id === lauraP.id && meL.notes === null && meL.yearly_budget === null, meL)
  s = await st(C)
  t('a second recipient of a multi-recipient gift (Carl) is hidden from it too', !s.gifts.some((g) => g.id === giftLC.id) && has(s, 'SECRET-GIFT-MULTI').length === 0)
  t('other members see all of it', (await st(D)).gifts.some((g) => g.id === giftLC.id) && (await st(D)).items.some((i) => i.id === ideaL.id))

  // ================= More plans: ideas by other members, a third member, occasion about Laura =================
  const ideaByC = (await idea(C, { person_id: lauraP.id, title: 'SECRET-IDEA-CARL' })).i
  const danP = (await st(A)).persons.find((p) => p.id === preDani.id)
  await A.put(`/api/persons/${danP.id}`, { notes: 'SECRET-DAN-NOTE', yearly_budget: 99 })
  const ideaD = (await idea(A, { person_id: danP.id, title: 'SECRET-DAN-IDEA' })).i
  const giftD = (await gift(A, { title: 'SECRET-DAN-GIFT', recipient_ids: [danP.id], price: 33 })).g
  const visible = (await gift(A, { title: 'VISIBLE-GIFT', recipient_ids: [carlP.id], givers: [{ person_id: lauraP.id }], price: 10 })).g
  const inboxIdea = (await A.post('/api/items', { title: 'INBOX-IDEA' })).data.inbox_items.find((i) => i.title === 'INBOX-IDEA')
  s = await st(L)
  t('Laura does not see what Carl planned for her either (ideas by any member)', !s.items.some((i) => i.id === ideaByC.id) && has(s, 'SECRET-IDEA-CARL').length === 0)
  t('Laura sees plans for others, gifts where she is a giver, and the inbox', s.items.some((i) => i.id === ideaD.id) && s.gifts.some((g) => g.id === visible.id) && s.inbox_items.some((i) => i.id === inboxIdea.id))
  s = await st(D)
  t('three members: Dan sees nothing planned for him, but what is planned for Laura', has(s, 'SECRET-DAN-IDEA', 'SECRET-DAN-GIFT', 'SECRET-DAN-NOTE').length === 0 && s.items.some((i) => i.id === ideaByC.id) && s.persons.find((p) => p.is_me).yearly_budget === null)
  t('Carl sees both', (await st(C)).items.some((i) => i.id === ideaD.id) && (await st(C)).gifts.some((g) => g.id === giftD.id))
  // Occasion about Laura: her birthday (budget/notes are planning data), exclusion marks
  s = await st(A)
  const bday = s.occasions.find((o) => o.type === 'birthday' && o.person_id === lauraP.id)
  t('the birthday occasion of Laura exists', !!bday)
  r = await A.put(`/api/occasions/${bday.id}`, { budget: 80, notes: 'SECRET-OCC-NOTE' })
  t('Anna sets budget and notes of the birthday', r.data.occasions.find((o) => o.id === bday.id).budget === 80)
  s = await st(L)
  const bL = s.occasions.find((o) => o.id === bday.id)
  t('Laura sees her birthday but neither budget nor notes', bL && bL.budget === null && bL.notes === null && has(s, 'SECRET-OCC-NOTE').length === 0, bL)
  r = await L.put(`/api/occasions/${bday.id}`, { budget: 1, notes: 'overwritten' })
  const bA = (await st(A)).occasions.find((o) => o.id === bday.id)
  t('Laura cannot overwrite budget/notes of her birthday', r.status === 200 && bA.budget === 80 && bA.notes === 'SECRET-OCC-NOTE', bA)
  r = await L.del(`/api/occasions/${bday.id}`)
  t('Laura cannot delete the occasion plans hang on', code(r, 403, 'own_occasion'), r.data)
  r = await L.post('/api/occasions', { name: 'Own party', date: '2099-03-03', type: 'other', person_id: lauraP.id, budget: 5, notes: 'x' })
  t('creating an occasion about oneself drops budget and notes', r.status === 200 && r.data.occasions.find((o) => o.name === 'Own party').budget === null, r.data?.occasions?.find((o) => o.name === 'Own party'))
  // Exclusion marks and participant edits
  const xmas = (await A.post('/api/occasions', { name: 'Xmas', type: 'christmas', date: '2099-12-24', audience: 'all' })).data.occasions.find((o) => o.name === 'Xmas')
  await A.put(`/api/occasions/${xmas.id}/persons/${lauraP.id}`, { excluded: true })
  t('Laura does not see that she is left out', !(await st(L)).occasions.find((o) => o.id === xmas.id).excluded_ids.includes(lauraP.id))
  r = await L.put(`/api/occasions/${xmas.id}`, { name: 'Xmas edited', audience: 'selected', person_ids: [carlP.id], excluded_ids: [] })
  t('Laura edits the occasion: the exclusion mark of her person is not dropped', r.status === 200 && (await st(A)).occasions.find((o) => o.id === xmas.id).excluded_ids.includes(lauraP.id), (await st(A)).occasions.find((o) => o.id === xmas.id))
  r = await L.put(`/api/occasions/${xmas.id}/persons/${lauraP.id}`, { excluded: false })
  t('Laura cannot change her own exclusion', (await st(A)).occasions.find((o) => o.id === xmas.id).excluded_ids.includes(lauraP.id))

  // ================= Leak audit: every route by id, as Laura =================
  const hiddenGifts = [giftL.id, giftLC.id]
  for (const gid of hiddenGifts) {
    const nf = (x) => code(x, 404, 'gift_not_found')
    t(`gift ${gid}: PUT/DELETE/status/payment/settle/events answer "not found"`,
      nf(await L.put(`/api/gifts/${gid}`, { title: 'x' })) && nf(await L.del(`/api/gifts/${gid}`)) && nf(await L.post(`/api/gifts/${gid}/status`, { status: 'given' }))
      && nf(await L.post(`/api/gifts/${gid}/payment`, { payment_status: 'paid', payer_id: carlP.id })) && nf(await L.post(`/api/gifts/${gid}/givers/${carlP.id}/settle`, { settled: true })) && nf(await L.get(`/api/gifts/${gid}/events`)))
  }
  t('a gift or idea that does not exist answers the same way as a hidden one', code(await L.get('/api/gifts/999999/events'), 404, 'gift_not_found') && code(await L.put(`/api/items/${ideaL.id}`, { title: 'x' }), 404, 'entry_not_found') && code(await L.put('/api/items/999999', { title: 'x' }), 404, 'entry_not_found'))
  t('idea by id: DELETE/assign are "not found"', code(await L.del(`/api/items/${ideaL.id}`), 404, 'entry_not_found') && code(await L.post(`/api/items/${ideaL.id}/assign`, { person_id: carlP.id }), 404, 'entry_not_found') && code(await L.del(`/api/items/${ideaByC.id}`), 404, 'entry_not_found'))
  r = await gift(L, { title: 'Probe', recipient_ids: [lauraP.id] })
  t('planning a gift for oneself is refused', code(r.r, 400, 'self_gift'), r.r.data)
  r = await gift(L, { title: 'Probe2', recipient_ids: [carlP.id, lauraP.id] })
  t('... also with other recipients', code(r.r, 400, 'self_gift'), r.r.data)
  r = await gift(L, { title: 'Probe3', recipient_ids: [carlP.id], item_id: ideaL.id })
  t('a gift cannot be made from a hidden idea', code(r.r, 404, 'entry_not_found'), r.r.data)
  r = await idea(L, { person_id: lauraP.id, title: 'Probe4' })
  t('an idea for oneself is refused', code(r.r, 400, 'self_idea'), r.r.data)
  s = await st(A)
  t('after all those attempts the hidden rows are untouched', s.gifts.filter((g) => hiddenGifts.includes(g.id)).length === 2 && s.items.some((i) => i.id === ideaL.id && i.title === 'SECRET-IDEA') && s.gifts.find((g) => g.id === giftL.id).title === 'SECRET-GIFT' && s.gifts.find((g) => g.id === giftL.id).status === 'planned')
  // Another member's edit keeps hidden rows
  r = await A.put(`/api/gifts/${giftLC.id}`, { recipient_ids: [lauraP.id, carlP.id, danP.id], title: 'SECRET-GIFT-MULTI' })
  t('replacing the recipients of a multi-recipient gift keeps the hidden recipient', r.status === 200 && r.data.gifts.find((g) => g.id === giftLC.id).recipient_ids.includes(lauraP.id), r.data?.gifts?.find((g) => g.id === giftLC.id))
  t('...and it stays hidden from Laura', !(await st(L)).gifts.some((g) => g.id === giftLC.id))

  // Export / backup of the space as a member
  r = await L.get('/api/export')
  t('export by Laura holds none of the hidden rows, notes or budgets', r.status === 200 && has(r.data, ...LS).length === 0 && r.data.persons.find((p) => p.is_me).notes === null && r.data.persons.find((p) => p.is_me).yearly_budget === null, has(r.data, ...LS))
  r = await D.get('/api/export')
  t('export by Dan holds his own rows neither', has(r.data, 'SECRET-DAN-IDEA', 'SECRET-DAN-GIFT', 'SECRET-DAN-NOTE').length === 0 && r.data.persons.some((p) => p.name === 'Laura' && p.notes === 'SECRET-NOTE'))
  r = await A.get('/api/export')
  t('export by Anna holds the plans for Laura and Dan (control)', has(r.data, 'SECRET-IDEA', 'SECRET-GIFT', 'SECRET-DAN-GIFT').length === 3)

  // API v1 (key of Laura)
  r = await L.post('/api/account/api-keys', { name: 'k', scopes: ['read', 'write'] })
  const KEY = r.data.secret
  const v1 = async (url, init) => { const x = await fetch(BASE + '/api/v1' + url, { ...init, headers: { Authorization: `Bearer ${KEY}`, ...(init?.body ? { 'Content-Type': 'application/json' } : {}) } }); return { status: x.status, data: await x.json().catch(() => null) } }
  const sp = `space=${home.id}`
  const v = [await v1(`/persons?${sp}`), await v1(`/ideas?${sp}`), await v1(`/gifts?${sp}`), await v1(`/occasions?${sp}`), await v1(`/ideas?${sp}&person=${lauraP.id}`)]
  t('API v1 (persons, ideas, gifts, occasions) leaks nothing to Laura', v.slice(0, 4).every((x) => x.status === 200) && has(v.map((x) => x.data), ...LS).length === 0 && v[2].data.every((g) => !hiddenGifts.includes(g.id)) && v[3].data.find((o) => o.id === bday.id).budget === null, has(v.map((x) => x.data), ...LS))
  t('API v1 ideas of her own person: nothing', v[4].status === 200 && v[4].data.length === 0, v[4])
  r = await v1('/ideas', { method: 'POST', body: JSON.stringify({ space: home.id, title: 'ProbeApi', person: lauraP.id }) })
  t('API v1: an idea for herself is refused', code(r, 400, 'self_idea'), r.data)
  r = await v1('/capture', { method: 'POST', body: JSON.stringify({ space: home.id, text: 'Something nice', person: 'Laura' }) })
  t('API v1 capture for herself is refused', code(r, 400, 'self_idea'), r.data)

  // AI (mock): the prompt carries only what the requesting user may see
  await A.put('/api/admin/ai', { ai_enabled: true, ai_provider: 'mock', ai_prices: { mock: { input_per_mtok: 1, output_per_mtok: 2 } } })
  fs.writeFileSync(AI_LOG, '')
  r = await L.post('/api/ai/suggest', { person_id: lauraP.id })
  t('AI: no suggestions for oneself', code(r, 403, 'self_ideas_ai'), r.data)
  r = await L.post('/api/ai/suggest', { person_id: carlP.id })
  t('AI: suggestions for Carl work for Laura', r.status === 200, r.data)
  const logL = fs.readFileSync(AI_LOG, 'utf8')
  t('AI: the prompt sent for Laura holds nothing hidden from her (the multi-recipient gift of Carl)', logL.includes('VISIBLE-GIFT') && !logL.includes('SECRET'), logL.slice(0, 300))
  fs.writeFileSync(AI_LOG, '')
  r = await A.post('/api/ai/suggest', { person_id: carlP.id })
  t('AI (control): the prompt of Anna for Carl holds the multi-recipient gift', r.status === 200 && fs.readFileSync(AI_LOG, 'utf8').includes('SECRET-GIFT-MULTI'))

  // Images of hidden ideas and gifts
  fs.mkdirSync(path.join(DATA, 'images'), { recursive: true })
  const img = (n) => { const name = n.repeat(40) + '.jpg'; fs.writeFileSync(path.join(DATA, 'images', name), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8, 9])); return `/api/images/${name}` }
  const imgGift = img('a'), imgIdea = img('b'), imgShared = img('c'), imgFree = img('d')
  await gift(A, { title: 'IMG-GIFT', recipient_ids: [lauraP.id], image_url: imgGift })
  await idea(A, { person_id: lauraP.id, title: 'IMG-IDEA', image_url: imgIdea })
  await idea(A, { person_id: lauraP.id, title: 'IMG-SHARED-1', image_url: imgShared })
  const wl = (await L.post('/api/wishlists', { title: 'LW' })).data
  const listId = wl.id ?? wl.wishlist?.id
  await L.post(`/api/wishlists/${listId}/wishes`, { title: 'Wish1', image_url: imgShared })
  const fetchImg = async (c, u) => (await c.get(u)).status
  t('image of a hidden gift: 404 for Laura, 200 for Anna and Carl', (await fetchImg(L, imgGift)) === 404 && (await fetchImg(A, imgGift)) === 200 && (await fetchImg(C, imgGift)) === 200)
  t('image of a hidden idea: 404 for Laura, 200 for Anna', (await fetchImg(L, imgIdea)) === 404 && (await fetchImg(A, imgIdea)) === 200)
  t('an image that a wish of hers uses as well is no secret', (await fetchImg(L, imgShared)) === 200)
  t('an image nothing uses yet (just uploaded) is served', (await fetchImg(L, imgFree)) === 200)

  // Reserve & plan: a gift FOR the owner of the wishlist
  await L.post(`/api/wishlists/${listId}/spaces`, { space_id: home.id })
  const wishes = (await L.get(`/api/wishlists/${listId}`)).data.wishes
  const wish1 = wishes.find((w) => w.title === 'Wish1')
  r = await A.post(`/api/wishes/${wish1.id}/reserve`, { plan: true })
  t('Anna reserves the wish of Laura and plans it', r.status === 200, r.data)
  s = await st(A)
  t('Anna sees the planned gift for Laura', s.gifts.some((g) => g.title === 'Wish1' && g.recipient_ids.includes(lauraP.id)))
  s = await st(L)
  t('Laura does not see the gift planned from her own wish', !s.gifts.some((g) => g.title === 'Wish1') && has(s, '"Wish1"').length === 0)

  // Offline replies
  const op = randomUUID()
  r = await L.post('/api/gifts', { title: 'Offline gift', recipient_ids: [carlP.id] }, { 'X-Op-Id': op })
  t('offline create (op id) answers with a state without hidden rows', r.status === 200 && has(r.data, ...LS).length === 0 && r.data.gifts.some((g) => g.title === 'Offline gift'), has(r.data, ...LS))
  const r2 = await L.post('/api/gifts', { title: 'Offline gift', recipient_ids: [carlP.id] }, { 'X-Op-Id': op })
  t('the repeat of an op answers the same, still without hidden rows', r2.status === 200 && has(r2.data, ...LS).length === 0 && r2.data.gifts.filter((g) => g.title === 'Offline gift').length === 1)
  r = await L.put(`/api/gifts/${giftL.id}`, { title: 'x' }, { 'X-Op-Id': randomUUID() })
  t('an offline write to a hidden gift is "not found" (the client turns it into a conflict, it never resurrects the row)', code(r, 404, 'gift_not_found'), r.data)
  r = await L.del(`/api/items/${ideaL.id}`, { 'X-Op-Id': randomUUID() })
  t('...also for an idea', code(r, 404, 'entry_not_found'), r.data)

  // ================= Audit log, administrator who is the recipient =================
  r = await A.put(`/api/admin/users/${lauraUid}`, { role: 'admin' })
  t('Laura becomes an administrator', r.status === 200, r.data)
  const goneGift = (await gift(A, { title: 'GONE-GIFT', recipient_ids: [lauraP.id] })).g
  await A.del(`/api/gifts/${goneGift.id}`)
  await A.put(`/api/persons/${lauraP.id}`, { notes: 'edited again' })
  await A.put(`/api/gifts/${visible.id}`, { notes: 'a visible edit' })
  const entries = (c, q = '') => c.get(`/api/admin/audit?limit=200${q}`)
  const al = await entries(L)
  const aa = await entries(A)
  const planActs = (items) => items.filter((e) => /^(gift|item)\./.test(e.action))
  const secretIds = [giftL.id, giftLC.id, goneGift.id, ideaL.id, ideaByC.id]
  t('admin audit: the entries about gifts and ideas for Laura are hidden from her', al.status === 200 && planActs(al.data.items).every((e) => !secretIds.includes(Number(e.target_id)))
    && !al.data.items.some((e) => e.action === 'gift.create' && e.details?.surprise_for?.includes(lauraUid)) && !al.data.items.some((e) => e.action === 'gift.delete' && Number(e.target_id) === goneGift.id), planActs(al.data.items).map((e) => [e.action, e.target_id]))
  t('admin audit: Anna sees them (control) and Laura still sees entries about visible gifts (not over-masked)', planActs(aa.data.items).length > planActs(al.data.items).length && planActs(al.data.items).some((e) => e.action === 'gift.update' && Number(e.target_id) === visible.id), [planActs(aa.data.items).length, planActs(al.data.items).length])
  t('admin audit: edits of her own person by others are hidden, the count says how many', !al.data.items.some((e) => e.action === 'person.update' && Number(e.target_id) === lauraP.id && e.actor_user_id !== lauraUid) && aa.data.items.some((e) => e.action === 'person.update' && Number(e.target_id) === lauraP.id) && al.data.hidden_own > 0, al.data.hidden_own)
  const rev = await entries(L, '&reveal_own=1')
  t('admin audit: revealing is explicit (and shows them)', rev.data.items.some((e) => e.action === 'gift.delete' && Number(e.target_id) === goneGift.id) && rev.data.hidden_own === 0)
  const exp = await L.get('/api/admin/audit/export?format=json')
  t('admin audit export hides them as well', exp.status === 200 && !(Array.isArray(exp.data) ? exp.data : []).some((e) => e.action === 'gift.delete' && Number(e.target_id) === goneGift.id))
  t('admin audit: filtering by action cannot be used to probe', (await entries(L, '&action=gift.delete')).data.items.every((e) => Number(e.target_id) !== goneGift.id))
  t('the assign entry carries the merged person', aa.data.items.some((e) => e.action === 'person.link' && e.details?.merged_person_id === lauraAuto.id && e.details?.user_id === lauraUid), aa.data.items.filter((e) => e.action === 'person.link').map((e) => e.details))

  // ================= Leave and rejoin =================
  const personsBefore = (await st(A)).persons.length
  r = await A.del(`/api/spaces/${home.id}/members/${lauraUid}`)
  t('Anna removes Laura', r.status === 200)
  s = await st(A)
  t('the person of a removed member stays linked to the account (so plans stay hidden when they come back)', s.persons.find((p) => p.id === lauraP.id)?.linked_user_id === lauraUid && s.persons.find((p) => p.id === lauraP.id).is_member === 0)
  ;({ x: r } = await join(L, {}))
  s = await st(L)
  t('rejoining by any invitation gives her the same person back: nothing leaks, no second person', r.status === 200 && s.persons.length === personsBefore && s.persons.find((p) => p.is_me)?.id === lauraP.id && has(s, ...LS).length === 0, [s.persons.length, personsBefore])

  // ================= Import creates flagged persons for the other members =================
  const imp = (await A.post('/api/spaces', { name: 'Imp' })).data.spaces.find((x) => x.name === 'Imp')
  const invI = await A.post(`/api/spaces/${imp.id}/invites`, {}, { 'X-Space': String(imp.id) })
  await C.post(`/api/invites/${invI.data.token}/accept`)
  const dump = (await A.get('/api/export')).data
  r = await A.post('/api/import', dump, { 'X-Space': String(imp.id) })
  t('import into a space with another member', r.status === 200, r.data)
  const stImp = (await A.get('/api/state', { 'X-Space': String(imp.id) })).data
  const carlImp = stImp.persons.find((p) => p.linked_user_id === carlUid)
  t('import: the other member gets a person that has to be assigned (the imported persons stay unlinked)', carlImp?.needs_assignment === 1 && stImp.persons.some((p) => p.name === 'Carl' && p.linked_user_id === null && p.member_match === carlImp.id), stImp.persons.map((p) => [p.name, p.linked_user_id, p.needs_assignment, p.member_match]))

  // ================= Schema 6 migration =================
  await stop()
  const mig = new DatabaseSync(path.join(DATA, 'wishlist.db'))
  mig.exec('ALTER TABLE persons DROP COLUMN needs_assignment; ALTER TABLE space_invites DROP COLUMN person_id; PRAGMA user_version = 5')
  mig.close()
  await start()
  const db2 = rawDb()
  const cols = (tbl) => db2.prepare(`PRAGMA table_info(${tbl})`).all().map((c) => c.name)
  t('migration 5 -> 6 adds both columns and bumps the version', cols('persons').includes('needs_assignment') && cols('space_invites').includes('person_id') && db2.prepare('PRAGMA user_version').get().user_version >= 6)
  db2.close()
  await stop()
  await start()
  t('a second start finds everything in place', (await new Client().get('/healthz')).status === 200)

  // ================= Schema 6 migration: existing shared spaces are reviewed once =================
  // Build a database as the 1.2.0 code leaves it: a member who joined got an auto-created person (here "Laura Mueller") while the
  // inviter already planned for an unlinked "Laura"; plus spaces and members that must NOT be flagged.
  await stop()
  const MA = new Client()
  await start(MIG_DATA)
  r = await MA.post('/api/auth/setup', { name: 'Mia', email: 'mia@example.com', password: 'secret123' })
  const miaUid = r.data.user.id
  const regM = async (c, name, email) => {
    const inv = await MA.post('/api/admin/invites', {})
    return (await c.post('/api/auth/register', { name, email, password: 'secret456', invite: inv.data.url.split('=')[1] })).data.user.id
  }
  const [uLaura, uBen, uCy] = [await regM(new Client(), 'Laura Mueller', 'lm@example.com'), await regM(new Client(), 'Ben', 'ben@example.com'), await regM(new Client(), 'Cy', 'cy@example.com')]
  const mkSpace = async (name, members) => {
    const sp = (await MA.post('/api/spaces', { name })).data.spaces.find((x) => x.name === name)
    for (const u of members) {
      const cl = new Client()
      await cl.post('/api/auth/login', { email: { [uLaura]: 'lm@example.com', [uBen]: 'ben@example.com', [uCy]: 'cy@example.com' }[u], password: 'secret456' })
      const inv = (await MA.post(`/api/spaces/${sp.id}/invites`, {}, { 'X-Space': String(sp.id) })).data
      await cl.post(`/api/invites/${inv.token}/accept`)
    }
    return sp.id
  }
  const sp1 = await mkSpace('Mig-Family', [uLaura, uBen]) // Laura's plans exist for "Laura", Ben is a member without plans, Cy not a member
  const sp2 = await mkSpace('Mig-NoPlans', [uBen]) // an unlinked person without plans: nothing to flag
  const sp3 = await mkSpace('Mig-Linked', [uCy]) // the person of the member has plans itself: nothing to flag
  const mdb = new DatabaseSync(path.join(MIG_DATA, 'wishlist.db'), { timeout: 5000 })
  const addPerson = (sp, name, linked) => Number(mdb.prepare('INSERT INTO persons (name, space_id, linked_user_id) VALUES (?,?,?)').run(name, sp, linked ?? null).lastInsertRowid)
  const addIdea = (pid, title) => mdb.prepare('INSERT INTO items (person_id, title, inbox, space_id) VALUES (?,?,0,?)').run(pid, title, mdb.prepare('SELECT space_id FROM persons WHERE id=?').get(pid).space_id)
  const plainLaura = addPerson(sp1, 'Laura', null)
  addIdea(plainLaura, 'Mig idea')
  addPerson(sp2, 'Nobody', null)
  const cyP = mdb.prepare('SELECT id FROM persons WHERE space_id=? AND linked_user_id=?').get(sp3, uCy).id
  addIdea(cyP, 'Cy idea')
  addPerson(sp3, 'Other', null)
  const pOf = (sp, u) => mdb.prepare('SELECT id FROM persons WHERE space_id=? AND linked_user_id=?').get(sp, u).id
  // As 1.2.0 left it: no such columns, schema 5, no review marker
  mdb.exec('UPDATE persons SET needs_assignment=0')
  mdb.exec('ALTER TABLE persons DROP COLUMN needs_assignment; ALTER TABLE space_invites DROP COLUMN person_id; PRAGMA user_version = 5')
  mdb.exec("DELETE FROM system_settings WHERE key='surprise_review_done'")
  mdb.close()
  await stop()
  await start(MIG_DATA)
  const flagged = () => {
    const d = new DatabaseSync(path.join(MIG_DATA, 'wishlist.db'), { timeout: 5000 })
    const rows = d.prepare('SELECT p.id, p.name, p.space_id, p.needs_assignment FROM persons p WHERE p.needs_assignment=1').all()
    d.close()
    return rows
  }
  let fl = flagged()
  t('migration review: every auto-created member person of the space with a planned-for unlinked person is flagged (names differ; Ben too, the owner confirms)', fl.length === 2 && fl.every((x) => x.space_id === sp1) && fl.some((x) => x.name === 'Laura Mueller') && fl.some((x) => x.name === 'Ben'), fl)
  t('migration review: owners, members of a space without planned-for unlinked person, and a member person with plans are not flagged', !fl.some((x) => [sp2, sp3].includes(x.space_id)) && !fl.some((x) => x.name === 'Mia'), fl)
  // The owner sees the warning, the member does not
  const mo = new Client(); await mo.post('/api/auth/login', { email: 'mia@example.com', password: 'secret123' })
  const stM = (await mo.get('/api/state', { 'X-Space': String(sp1) })).data
  t('migration review: the owner gets the flag in the state, with the look-alike hint for the planned-for person', stM.persons.find((p) => p.name === 'Laura Mueller')?.needs_assignment === 1)
  const lc = new Client(); await lc.post('/api/auth/login', { email: 'lm@example.com', password: 'secret456' })
  t('migration review: the flagged member is not told', (await lc.get('/api/state', { 'X-Space': String(sp1) })).data.persons.find((p) => p.is_me)?.needs_assignment === 0)
  // Owner resolves it: confirm clears it; a second start does not flag it again (runs once)
  for (const x of fl) r = await mo.post(`/api/persons/${x.id}/confirm`, {}, { 'X-Space': String(sp1) })
  t('migration review: confirming clears the flags', r.status === 200 && flagged().length === 0, flagged())
  await stop()
  await start(MIG_DATA)
  t('migration review: a second start does not flag again', flagged().length === 0, flagged())
  await stop()
  // A fresh database with this very situation created by the current code never needs the review (marker set on first start): no flags
  const FRESH = path.join(os.tmpdir(), 'wl-surprise-fresh-' + Date.now())
  fs.mkdirSync(FRESH, { recursive: true })
  await start(FRESH)
  await stop()
  await start(FRESH)
  const fd = new DatabaseSync(path.join(FRESH, 'wishlist.db'), { timeout: 5000 })
  t('fresh 1.3 database: no flags, review marker set', fd.prepare('SELECT COUNT(*) AS n FROM persons WHERE needs_assignment=1').get().n === 0 && !!fd.prepare("SELECT 1 FROM system_settings WHERE key='surprise_review_done'").get())
  fd.close()
  await stop()
  fs.rmSync(FRESH, { recursive: true, force: true })
  await start()
}

try {
  await main()
} catch (e) {
  results.push('CRASH ' + e.stack); failN++
} finally {
  try { await stop() } catch {}
  console.log(results.join('\n'))
  console.log(`surprise: ${pass} passed, ${failN} failed`)
  await new Promise((r) => setTimeout(r, 500))
  fs.rmSync(DATA, { recursive: true, force: true })
  fs.rmSync(MIG_DATA, { recursive: true, force: true })
  fs.rmSync(AI_LOG, { force: true })
  process.exit(failN ? 1 : 0)
}
