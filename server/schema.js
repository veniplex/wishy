// Schema versioning via PRAGMA user_version.
//
// db.js creates the complete schema in its final form on a fresh database; the baseline is version 1 and there are no
// migration steps yet. The version stored in the database lets us
//  - refuse to run (maintenance page) / refuse to restore a backup when the database is NEWER than this code knows, and
//  - tell whether an update has migrated the database (rollback of the update then restores the pre-update backup).
//
// How to add a migration in the future:
//  1. Change the final schema in db.js (CREATE TABLE ...) so fresh databases get the new shape directly.
//  2. Below, add an idempotent step that upgrades an existing database, guarded by `schemaVersion() < n`, run it inside
//     tx(...), and call bumpSchema(n, 'short-name') afterwards, using the next free number from the list.
//  3. Register the number here.
//
// Assigned numbers:
//   1  initial schema (baseline)
//   2  persons.photo_file (person photos)
//   3  relationship types per space (persons.relationship = type key; relationship_group no longer used)
//   4  guest claims: wishlists.guest_claims, wishlist_guests, reservations.guest_id/ip/user_agent
//   5  passkeys for passwordless sign-in (user_webauthn.passwordless)
//   6  surprise protection: space_invites.person_id (invitation for a person), persons.needs_assignment (member without a matching person)
import { createHash } from 'node:crypto'
import { db, tx } from './db.js'
import { migrateRelationshipTypes } from './relationship-core.js'

export const schemaVersion = (handle = db) => Number(handle.prepare('PRAGMA user_version').get().user_version) || 0

/** Raises the schema version to at least n (idempotent) and logs the step. */
let known = 0
/** Highest schema version THIS code knows (maximum of all bumpSchema calls since startup). */
export const knownSchemaVersion = () => known

export function bumpSchema(n, name) {
  n = Math.floor(Number(n))
  if (!(n > 0) || n > 1_000_000) throw new Error(`Invalid schema version: ${n}`)
  known = Math.max(known, n)
  if (schemaVersion() >= n) return false
  db.exec(`PRAGMA user_version = ${n}`)
  try {
    const r = db.prepare("SELECT value FROM system_settings WHERE key='schema_history'").get()
    const hist = r ? JSON.parse(r.value) : []
    hist.push({ version: n, name: String(name || '').slice(0, 80), at: new Date().toISOString() })
    db.prepare("INSERT INTO system_settings (key,value) VALUES ('schema_history',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(
      JSON.stringify(hist.slice(-100)),
    )
  } catch {
    /* the history is informational only */
  }
  return true
}

/** Fingerprint of the schema definition (tables, columns, indexes), independent of user_version. */
export function schemaFingerprint(handle = db) {
  const rows = handle
    .prepare("SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name")
    .all()
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex').slice(0, 16)
}

bumpSchema(1, 'initial')

// 2: person photos. Fresh databases already have the column (db.js); older ones get it added (additive only).
if (schemaVersion() < 2) {
  tx(() => {
    if (!db.prepare('PRAGMA table_info(persons)').all().some((c) => c.name === 'photo_file')) db.exec('ALTER TABLE persons ADD COLUMN photo_file TEXT')
    bumpSchema(2, 'person-photos')
  })
} else bumpSchema(2, 'person-photos')


// 3: relationship types. The table is created by db.js (IF NOT EXISTS); here every space gets its built-in types and the free text in
// persons.relationship is converted to type keys (distinct values per space, case-insensitive; names of built-ins map to the built-in).
// persons.relationship_group is simply left unused (no DROP COLUMN). Idempotent: a second run finds only keys.
if (schemaVersion() < 3) {
  tx(() => {
    migrateRelationshipTypes()
    bumpSchema(3, 'relationship-types')
  })
} else bumpSchema(3, 'relationship-types')


// 4: guest claims. wishlists.guest_claims (owner setting, default on), reservations.ip / user_agent (admin only), the table
// wishlist_guests (created by db.js) and reservations.guest_id: claims of guests belong to a guest of the list, identified by a key that
// only the guest's browser (and the guest's personal link) holds. Claims of 1.0/1.1 keep guest_id NULL and are still identified by name.
// Additive and guarded: a fresh database already has everything (db.js), a second run finds it. The guarded column step also runs on
// databases that were already at 4 while 1.2.0 was in development.
function ensureGuestColumns() {
  const has = (table, col) => db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col)
  if (!has('wishlists', 'guest_claims')) db.exec('ALTER TABLE wishlists ADD COLUMN guest_claims INTEGER NOT NULL DEFAULT 1')
  for (const c of ['ip', 'user_agent']) if (!has('reservations', c)) db.exec(`ALTER TABLE reservations ADD COLUMN ${c} TEXT`)
  if (!has('reservations', 'guest_id')) db.exec('ALTER TABLE reservations ADD COLUMN guest_id INTEGER REFERENCES wishlist_guests(id) ON DELETE CASCADE')
}
if (schemaVersion() < 4) {
  tx(() => {
    ensureGuestColumns()
    bumpSchema(4, 'guest-claims')
  })
} else {
  tx(ensureGuestColumns)
  bumpSchema(4, 'guest-claims')
}

// 5: passkeys for passwordless sign-in. user_webauthn.passwordless: 1 = registered as a discoverable credential with user verification
// (usable for sign-in without a password), 0 = second factor only (security key without a resident key), NULL = unknown (registered
// before this version; works as before). Additive and guarded; a fresh database already has the column (db.js).
if (schemaVersion() < 5) {
  tx(() => {
    if (!db.prepare('PRAGMA table_info(user_webauthn)').all().some((c) => c.name === 'passwordless')) db.exec('ALTER TABLE user_webauthn ADD COLUMN passwordless INTEGER')
    bumpSchema(5, 'passkey-login')
  })
} else bumpSchema(5, 'passkey-login')


// 6: surprise protection. space_invites.person_id: an invitation FOR a person (accepting it links that person to the account instead of
// creating a second one). persons.needs_assignment: set for the person that is created automatically for a member who joined without a
// match, until a manager assigns it to an existing person or confirms there is none. Additive and guarded; a fresh database already has
// both columns (db.js).
function ensureSurpriseColumns() {
  const has = (table, col) => db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col)
  if (!has('space_invites', 'person_id')) db.exec('ALTER TABLE space_invites ADD COLUMN person_id INTEGER')
  if (!has('persons', 'needs_assignment')) db.exec('ALTER TABLE persons ADD COLUMN needs_assignment INTEGER NOT NULL DEFAULT 0')
}
// One-off review of EXISTING shared spaces (before 1.3.0 the person a member got on joining was never matched with the person a manager had
// already planned for, so the member could see those plans). Flagged (needs_assignment = 1) is every person that is linked to a current
// non-owner member of a shared space and probably was created automatically: it was created at or after the member joined, nothing is
// planned for it (no idea, no gift), and the space has at least one unlinked, active person that has plans. The managers then get the
// warning with "assign person" / "no other person". Runs once (marker in system_settings), also for databases that were already at 6.
function flagAutoCreatedPersons() {
  if (db.prepare("SELECT 1 FROM system_settings WHERE key='surprise_review_done'").get()) return
  db.exec(`UPDATE persons SET needs_assignment=1 WHERE id IN (
    SELECT p.id FROM persons p
    JOIN spaces s ON s.id=p.space_id AND s.personal=0
    JOIN space_members m ON m.space_id=p.space_id AND m.user_id=p.linked_user_id AND m.role!='owner'
    WHERE p.created_at >= m.joined_at
      AND NOT EXISTS (SELECT 1 FROM items i WHERE i.person_id=p.id)
      AND NOT EXISTS (SELECT 1 FROM gift_recipients gr WHERE gr.person_id=p.id)
      AND EXISTS (SELECT 1 FROM persons q WHERE q.space_id=p.space_id AND q.linked_user_id IS NULL AND q.archived=0
        AND (EXISTS (SELECT 1 FROM items i WHERE i.person_id=q.id) OR EXISTS (SELECT 1 FROM gift_recipients gr WHERE gr.person_id=q.id))))`)
  db.prepare("INSERT INTO system_settings (key,value) VALUES ('surprise_review_done','1')").run()
}
if (schemaVersion() < 6) {
  tx(() => {
    ensureSurpriseColumns()
    flagAutoCreatedPersons()
    bumpSchema(6, 'surprise-protection')
  })
} else {
  tx(() => {
    ensureSurpriseColumns()
    flagAutoCreatedPersons()
  })
  bumpSchema(6, 'surprise-protection')
}
