use crate::{
    crypto::{SecretBox, random},
    hash, iso, now, number, scheduling, text,
};
use anyhow::{Result, anyhow, ensure};
use rusqlite::{Connection, OptionalExtension, params, types::ValueRef};
use serde_json::{Value, json};
use std::{collections::HashSet, path::Path, sync::Mutex};

// One validator serves both CLI writes and activation of stored configuration.
pub fn validate_booking_types(value: &Value) -> Result<()> {
    let entries = value
        .as_array()
        .ok_or_else(|| anyhow!("Booking types must be an array"))?;
    ensure!(
        !entries.is_empty() && entries.len() <= 10,
        "Booking types require 1..10 entries"
    );
    let mut ids = HashSet::new();
    let mut defaults = 0;
    for entry in entries {
        let object = entry
            .as_object()
            .ok_or_else(|| anyhow!("Booking types require object entries"))?;
        ensure!(
            object
                .keys()
                .all(|key| ["id", "label", "accountId", "calendarId", "default"]
                    .contains(&key.as_str())),
            "Booking types contain an unknown key"
        );
        let id = entry["id"].as_str().unwrap_or("");
        ensure!(
            !id.is_empty()
                && id.len() <= 32
                && id
                    .bytes()
                    .next()
                    .is_some_and(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
                && id
                    .bytes()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-'),
            "Booking types require valid ids"
        );
        ensure!(ids.insert(id), "Booking types require unique ids");
        let label = entry["label"].as_str().unwrap_or("");
        ensure!(
            (1..=40).contains(&label.chars().count())
                && !label
                    .chars()
                    .any(|c| matches!(c, '\r' | '\n' | '\u{85}' | '\u{2028}' | '\u{2029}')),
            "Booking types require single-line labels of 1..40 characters"
        );
        for key in ["accountId", "calendarId"] {
            ensure!(
                entry[key].as_str().is_some_and(|s| !s.is_empty()),
                "Booking types require non-empty accountId and calendarId strings"
            );
        }
        if let Some(default) = object.get("default") {
            let default = default
                .as_bool()
                .ok_or_else(|| anyhow!("Booking types default must be boolean"))?;
            defaults += usize::from(default);
        }
    }
    ensure!(defaults == 1, "Booking types require exactly one default");
    Ok(())
}

pub struct Store {
    connection: Mutex<Connection>,
    secret: SecretBox,
}
pub fn rows(c: &Connection, sql: &str, p: &[&dyn rusqlite::ToSql]) -> Result<Vec<Value>> {
    let mut stmt = c.prepare(sql)?;
    let names: Vec<_> = stmt.column_names().iter().map(|s| s.to_string()).collect();
    let values = stmt.query_map(p, |row| {
        let mut v = json!({});
        for (i, n) in names.iter().enumerate() {
            v[n] = match row.get_ref(i)? {
                ValueRef::Null => Value::Null,
                ValueRef::Integer(x) => json!(x),
                ValueRef::Real(x) => json!(x),
                ValueRef::Text(x) => json!(String::from_utf8_lossy(x)),
                ValueRef::Blob(_) => Value::Null,
            };
        }
        Ok(v)
    })?;
    Ok(values.collect::<std::result::Result<Vec<_>, _>>()?)
}
fn booking(c: &Connection, key: &str) -> Result<Value> {
    let mut v=rows(c,"SELECT idempotency_key AS idempotencyKey,start,end,buffer_minutes AS bufferMinutes,guest_name AS guestName,guest_email AS guestEmail,status,event_id AS eventId,meet_link AS meetLink,meeting_title AS meetingTitle,google_account_id AS googleAccountId,revision,pending_change AS pendingChange,created_at AS createdAt,booking_type AS bookingType,calendar_id AS calendarId,invite_id AS inviteId,brief FROM bookings WHERE idempotency_key=?",&[&key])?.into_iter().next().unwrap_or(Value::Null);
    if !v.is_null() {
        decode_pending(&mut v)?;
    }
    Ok(v)
}
/// Turns the stored `pendingChange` text into its object. Unreadable text is an
/// error, never "no change", which would free the day being moved to.
fn decode_pending(v: &mut Value) -> Result<()> {
    v["pendingChange"] = v["pendingChange"]
        .as_str()
        .map(serde_json::from_str)
        .transpose()?
        .unwrap_or(Value::Null);
    Ok(())
}
fn setting(c: &Connection, key: &str, fallback: Value) -> Result<Value> {
    let v: Option<String> = c
        .query_row("SELECT value FROM settings WHERE key=?", [key], |r| {
            r.get(0)
        })
        .optional()?;
    Ok(v.map(|s| serde_json::from_str(&s))
        .transpose()?
        .unwrap_or(fallback))
}
fn put(c: &Connection, key: &str, value: &Value) -> Result<()> {
    c.execute(
        "INSERT OR REPLACE INTO settings VALUES (?,?)",
        params![key, crate::canonical(value).to_string()],
    )?;
    Ok(())
}
const INVITE: &str = "SELECT id,guest_name AS guestName,topic,duration_minutes AS durationMinutes,booking_type AS bookingType,skip_caps AS skipCaps,created_at AS createdAt,expires_at AS expiresAt,revoked_at AS revokedAt,(SELECT status FROM bookings WHERE idempotency_key=invites.booking_key) AS bookingStatus FROM invites";
fn active_bookings(c: &Connection, own: Option<&str>) -> Result<Vec<Value>> {
    let mut bookings = rows(
        c,
        "SELECT start,end,status,buffer_minutes AS bufferMinutes,pending_change AS pendingChange FROM bookings WHERE status IN ('pending','confirmed') AND idempotency_key IS NOT ?",
        &[&own],
    )?;
    bookings.iter_mut().try_for_each(decode_pending)?;
    Ok(bookings)
}

pub(crate) fn slot_free(slot: &Value, buffer: f64, bookings: &[Value]) -> bool {
    let start = text(slot, "start");
    let end = text(slot, "end");
    bookings.iter().all(|row| {
        let buffer = buffer.max(number(row, "bufferMinutes"));
        let clear = |held: &Value| {
            scheduling::constraint(&start, &end, std::slice::from_ref(held), buffer).is_none()
        };
        let change = &row["pendingChange"];
        clear(row) && (change["action"] != "reschedule" || clear(change))
    })
}

fn check_slot(c: &Connection, v: &Value, exclude: &str) -> Result<()> {
    ensure!(
        slot_free(
            v,
            number(v, "bufferMinutes"),
            &active_bookings(c, Some(exclude))?
        ),
        "Booking conflict"
    );
    Ok(())
}
/// Gives a link to one booking, or says why it cannot take this one. Runs inside
/// the reservation transaction, so a refusal leaves nothing behind.
fn claim(c: &Connection, invite: &str, key: &str) -> Result<()> {
    let claimed = c.execute(
        "UPDATE invites SET booking_key=?2 WHERE id=?1 AND revoked_at IS NULL AND expires_at>?3 AND NOT EXISTS(SELECT 1 FROM bookings WHERE idempotency_key=invites.booking_key AND status IN ('pending','confirmed'))",
        params![invite, key, iso(now())],
    )?;
    if claimed == 1 {
        return Ok(());
    }
    if let Some(row) = rows(c, &format!("{INVITE} WHERE id=?"), &[&invite])?.first() {
        crate::invites::usable(row)?;
    }
    Err(anyhow!("This personal link is invalid."))
}
fn outcome(c: &Connection, key: &str, start: &str) -> Result<()> {
    c.execute(
        "INSERT OR IGNORE INTO booking_slot_outcomes VALUES (?,?,?,?)",
        params![hash(key), start, "rescheduled", iso(now())],
    )?;
    Ok(())
}
fn transaction<T>(c: &Connection, f: impl FnOnce(&Connection) -> Result<T>) -> Result<T> {
    c.execute_batch("BEGIN IMMEDIATE")?;
    match f(c) {
        Ok(v) => {
            c.execute_batch("COMMIT")?;
            Ok(v)
        }
        Err(e) => {
            c.execute_batch("ROLLBACK")?;
            Err(e)
        }
    }
}
impl Store {
    pub fn open(path: &str, secret: &str) -> Result<Self> {
        if let Some(p) = Path::new(path).parent()
            && !p.as_os_str().is_empty()
        {
            std::fs::create_dir_all(p)?;
        }
        let c = Connection::open(path)?;
        c.busy_timeout(std::time::Duration::from_secs(5))?;
        c.execute_batch("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY,value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS tokens (provider TEXT PRIMARY KEY,value TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY,expires_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS google_accounts (id TEXT PRIMARY KEY,token TEXT NOT NULL,version TEXT NOT NULL,connected_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS bookings (idempotency_key TEXT PRIMARY KEY,start TEXT NOT NULL,end TEXT NOT NULL,buffer_minutes INTEGER NOT NULL,guest_name TEXT,guest_email TEXT,status TEXT NOT NULL,event_id TEXT,created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS jaack_os_booking_changes (request_id TEXT PRIMARY KEY,source_id TEXT NOT NULL,request_hash TEXT NOT NULL,state TEXT NOT NULL CHECK(state IN ('pending','succeeded','uncertain','rejected')),response TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS booking_slot_outcomes (booking_hash TEXT NOT NULL,start TEXT NOT NULL,outcome TEXT NOT NULL CHECK(outcome='rescheduled'),recorded_at TEXT NOT NULL,PRIMARY KEY(booking_hash,start,outcome));
CREATE TABLE IF NOT EXISTS invites (id TEXT PRIMARY KEY,guest_name TEXT NOT NULL,topic TEXT NOT NULL,duration_minutes INTEGER NOT NULL,booking_type TEXT,skip_caps INTEGER NOT NULL,created_at TEXT NOT NULL,expires_at TEXT NOT NULL,revoked_at TEXT,booking_key TEXT);")?;
        let columns = rows(&c, "PRAGMA table_info(bookings)", &[])?;
        for (name, kind) in [
            ("meet_link", "TEXT"),
            ("meeting_title", "TEXT"),
            ("google_account_id", "TEXT"),
            ("booking_type", "TEXT"),
            ("calendar_id", "TEXT"),
            ("revision", "INTEGER NOT NULL DEFAULT 0"),
            ("pending_change", "TEXT"),
            ("source_id", "TEXT"),
            ("invite_id", "TEXT"),
            ("brief", "TEXT"),
        ] {
            if !columns.iter().any(|v| v["name"] == name) {
                c.execute_batch(&format!("ALTER TABLE bookings ADD COLUMN {name} {kind}"))?;
            }
        }
        for row in rows(
            &c,
            "SELECT idempotency_key FROM bookings WHERE source_id IS NULL",
            &[],
        )? {
            let key = text(&row, "idempotency_key");
            c.execute(
                "UPDATE bookings SET source_id=? WHERE idempotency_key=?",
                params![hash(&key), key],
            )?;
        }
        c.execute_batch(
            "CREATE UNIQUE INDEX IF NOT EXISTS bookings_source_id ON bookings(source_id)",
        )?;
        Ok(Self {
            connection: Mutex::new(c),
            secret: SecretBox::new(secret),
        })
    }
    // SQLite never holds a connection lock or transaction over a provider await.
    pub fn with<T>(&self, f: impl FnOnce(&Connection) -> Result<T>) -> Result<T> {
        let run = || {
            let c = self
                .connection
                .lock()
                .map_err(|_| anyhow!("Store unavailable"))?;
            f(&c)
        };
        if tokio::runtime::Handle::try_current().is_ok() {
            tokio::task::block_in_place(run)
        } else {
            run()
        }
    }
    pub fn get(&self, key: &str) -> Result<Value> {
        self.with(|c| booking(c, key))
    }
    pub fn setting(&self, key: &str, fallback: Value) -> Result<Value> {
        self.with(|c| setting(c, key, fallback))
    }
    pub fn booking_types(&self) -> Result<Value> {
        let rows = self.query("SELECT value FROM settings WHERE key='bookingTypes'", &[])?;
        let value = rows
            .first()
            .and_then(|row| serde_json::from_str::<Value>(&text(row, "value")).ok())
            .unwrap_or(Value::Null);
        Ok(if validate_booking_types(&value).is_ok() {
            value
        } else {
            Value::Null
        })
    }
    pub fn put(&self, key: &str, v: &Value) -> Result<()> {
        self.with(|c| put(c, key, v))
    }
    pub fn query(&self, sql: &str, p: &[&dyn rusqlite::ToSql]) -> Result<Vec<Value>> {
        self.with(|c| rows(c, sql, p))
    }
    pub fn execute(&self, sql: &str, p: &[&dyn rusqlite::ToSql]) -> Result<usize> {
        self.with(|c| Ok(c.execute(sql, p)?))
    }
    pub fn by_source(&self, id: &str) -> Result<Value> {
        let r = self.query(
            "SELECT idempotency_key FROM bookings WHERE source_id=?",
            &[&id],
        )?;
        r.first()
            .map(|v| self.get(&text(v, "idempotency_key")))
            .unwrap_or(Ok(Value::Null))
    }
    pub fn owner(v: &Value) -> Value {
        json!({"id":hash(&text(v,"idempotencyKey")),"source":"jev-calendar","start":v["start"],"end":v["end"],"status":v["status"],"revision":v["revision"],"pendingAction":v["pendingChange"]["action"],"createdAt":v["createdAt"]})
    }
    /// The integration view of a booking. The answer appears only when asked for,
    /// so the default response stays as it was.
    pub fn owner_read(v: &Value, include_brief: bool) -> Value {
        let mut result = Self::owner(v);
        if include_brief {
            result["brief"] = v["brief"].clone();
        }
        result
    }
    pub fn list_owner(&self, limit: i64, offset: i64, include_brief: bool) -> Result<Value> {
        let r=self.query("SELECT idempotency_key FROM bookings ORDER BY created_at DESC,idempotency_key DESC LIMIT ? OFFSET ?",&[&(limit+1),&offset])?;
        let values: Vec<_> = r
            .iter()
            .take(limit as usize)
            .map(|v| {
                self.get(&text(v, "idempotency_key"))
                    .map(|r| Self::owner_read(&r, include_brief))
            })
            .collect::<Result<_>>()?;
        Ok(
            json!({"bookings":values,"hasMore":r.len()>limit as usize,"limit":limit,"offset":offset}),
        )
    }
    /// Meetings that have not ended, soonest first, as the signed-in owner sees them.
    pub fn upcoming(&self) -> Result<Vec<Value>> {
        self.query(
            "SELECT start,end,status,guest_name AS guestName,meeting_title AS topic,brief FROM bookings WHERE status IN ('pending','confirmed') AND julianday(end)>julianday(?) ORDER BY julianday(start),idempotency_key LIMIT 100",
            &[&iso(now())],
        )
    }
    pub fn insert_invite(&self, v: &Value) -> Result<()> {
        self.with(|c| {
            c.execute(
                "INSERT INTO invites (id,guest_name,topic,duration_minutes,booking_type,skip_caps,created_at,expires_at) VALUES (?,?,?,?,?,?,?,?)",
                params![text(v, "id"), text(v, "guestName"), text(v, "topic"), v["durationMinutes"].as_i64(),
                    v["bookingType"].as_str(), v["skipCaps"] == true, text(v, "createdAt"), text(v, "expiresAt")],
            )?;
            Ok(())
        })
    }
    pub fn invite(&self, id: &str) -> Result<Value> {
        Ok(self
            .query(&format!("{INVITE} WHERE id=?"), &[&id])?
            .into_iter()
            .next()
            .unwrap_or(Value::Null))
    }
    /// The newest 100, plus every older link that could still take a booking
    /// once any unconfirmed one fails, so the owner can always revoke it.
    pub fn invites(&self) -> Result<Vec<Value>> {
        self.query(
            &format!("{INVITE} WHERE id IN (SELECT id FROM invites ORDER BY created_at DESC,id DESC LIMIT 100) OR (revoked_at IS NULL AND expires_at>? AND NOT EXISTS(SELECT 1 FROM bookings WHERE idempotency_key=invites.booking_key AND status='confirmed')) ORDER BY created_at DESC,id DESC"),
            &[&iso(now())],
        )
    }
    /// False when there is no such link. Revoking twice keeps the first time.
    pub fn revoke_invite(&self, id: &str) -> Result<bool> {
        Ok(self.execute(
            "UPDATE invites SET revoked_at=COALESCE(revoked_at,?) WHERE id=?",
            &[&iso(now()), &id],
        )? == 1)
    }
    pub fn assert_free(&self, v: &Value, exclude: &str) -> Result<()> {
        self.with(|c| check_slot(c, v, exclude))
    }
    /// Stores a new attempt, or reopens a failed one, as pending. A personal link
    /// is claimed in the same transaction.
    pub fn reserve(&self, v: &Value, invite: Option<&str>) -> Result<Value> {
        let key = text(v, "idempotencyKey");
        self.with(|c| transaction(c, |c| {
            let prior = booking(c, &key)?;
            if !prior.is_null() {
                if prior["status"] != "failed" {
                    return Ok(prior);
                }
                check_slot(c, v, &key)?;
                if let Some(invite) = invite {
                    claim(c, invite, &key)?;
                }
                c.execute(
                    "UPDATE bookings SET status='pending' WHERE idempotency_key=?",
                    [&key],
                )?;
                return booking(c, &key);
            }
            check_slot(c, v, "")?;
            if let Some(invite) = invite {
                claim(c, invite, &key)?;
            }
            c.execute(
                "INSERT INTO bookings (idempotency_key,source_id,start,end,buffer_minutes,guest_name,guest_email,meeting_title,google_account_id,booking_type,calendar_id,invite_id,brief,status,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'pending',?)",
                params![key, hash(&key), text(v, "start"), text(v, "end"),
                    number(v, "bufferMinutes"), v["guestName"].as_str(),
                    v["guestEmail"].as_str(), v["meetingTitle"].as_str(),
                    v["googleAccountId"].as_str(), v["bookingType"].as_str(),
                    v["calendarId"].as_str(), invite, v["brief"].as_str(), iso(now())],
            )?;
            booking(c, &key)
        }))
    }
    pub fn confirm(&self, key: &str, event: &Value) -> Result<Value> {
        self.execute(
            "UPDATE bookings SET status='confirmed',event_id=?,meet_link=? WHERE idempotency_key=?",
            &[&text(event, "id"), &event["meetLink"].as_str(), &key],
        )?;
        self.get(key)
    }
    pub fn begin_change(&self, key: &str, revision: i64, change: &Value) -> Result<Value> {
        self.with(|c| {
            transaction(c, |c| {
                let v = booking(c, key)?;
                ensure!(
                    v["status"] == "confirmed"
                        && v["revision"] == revision
                        && v["pendingChange"].is_null(),
                    "This booking changed. Reload it before trying again."
                );
                if change["action"] == "reschedule" {
                    check_slot(c, change, key)?;
                }
                c.execute(
                    "UPDATE bookings SET pending_change=? WHERE idempotency_key=?",
                    params![change.to_string(), key],
                )?;
                booking(c, key)
            })
        })
    }
    pub fn clear_change(&self, key: &str) -> Result<()> {
        self.execute(
            "UPDATE bookings SET pending_change=NULL WHERE idempotency_key=?",
            &[&key],
        )?;
        Ok(())
    }
    pub fn complete_change(&self, key: &str, v: &Value) -> Result<Value> {
        self.with(|c| transaction(c, |c| {
            if v["action"] == "cancel" {
                c.execute(
                    "UPDATE bookings SET status='cancelled',pending_change=NULL,revision=revision+1 WHERE idempotency_key=?",
                    [key],
                )?;
            } else {
                let old = booking(c, key)?;
                if crate::epoch(&text(&old, "start")) != crate::epoch(&text(v, "start")) {
                    outcome(c, key, &text(&old, "start"))?;
                }
                c.execute(
                    "UPDATE bookings SET start=?,end=?,buffer_minutes=?,pending_change=NULL,revision=revision+1 WHERE idempotency_key=?",
                    params![text(v, "start"), text(v, "end"), number(v, "bufferMinutes"), key],
                )?;
            }
            booking(c, key)
        }))
    }
    pub fn sync_event(&self, key: &str, event: &Value) -> Result<Value> {
        if event.is_null() || event["status"] == "cancelled" {
            return self.complete_change(key, &json!({"action":"cancel"}));
        }
        let old = self.get(key)?;
        let start = text(&event["start"], "dateTime");
        let end = text(&event["end"], "dateTime");
        if crate::epoch(&start) != crate::epoch(&text(&old, "start"))
            || crate::epoch(&end) != crate::epoch(&text(&old, "end"))
        {
            ensure!(
                !start.is_empty() && !end.is_empty(),
                "This event was changed in Google Calendar. Please contact Jaack to manage it."
            );
            self.with(|c|transaction(c,|c|{outcome(c,key,&text(&old,"start"))?;c.execute("UPDATE bookings SET start=?,end=?,revision=revision+1 WHERE idempotency_key=?",params![start,end,key])?;Ok(())}))?;
        }
        self.get(key)
    }
    /// Bookings that use up load limits. `own` is the stored booking being moved
    /// or retried, which must not count against itself.
    pub fn active_bookings(&self, own: Option<&str>) -> Result<Vec<Value>> {
        self.with(|c| active_bookings(c, own))
    }
    pub fn feedback(&self) -> Result<Vec<Value>> {
        let since = iso(now() - 365 * 86_400_000);
        let mut r=self.query("SELECT start,status AS outcome FROM bookings WHERE status IN ('confirmed','cancelled') AND created_at>=?",&[&since])?;
        r.extend(self.query(
            "SELECT start,outcome FROM booking_slot_outcomes WHERE recorded_at>=?",
            &[&since],
        )?);
        Ok(r)
    }
    pub fn accounts(&self) -> Result<Vec<Value>> {
        self.query("SELECT id,version,connected_at AS connectedAt FROM google_accounts ORDER BY connected_at,id",&[])
    }
    pub fn account(&self, id: &str) -> Result<Value> {
        let mut r = self
            .query(
                "SELECT id,version,token FROM google_accounts WHERE id=?",
                &[&id],
            )?
            .into_iter()
            .next()
            .unwrap_or(Value::Null);
        if !r.is_null() {
            r["token"] = serde_json::from_str(&self.secret.decrypt(&text(&r, "token"))?)?;
        }
        Ok(r)
    }
    pub fn connect(&self, id: &str, token: &Value) -> Result<()> {
        let encrypted = self.secret.encrypt(&token.to_string())?;
        self.with(|c| transaction(c, |c| {
            c.execute(
                "INSERT INTO google_accounts VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET token=excluded.token,version=excluded.version",
                params![id, encrypted, uuid::Uuid::new_v4().simple().to_string(), iso(now())],
            )?;
            for key in ["googleOwnerId", "googleBookingAccountId"] {
                if setting(c, key, Value::Null)?.is_null() {
                    put(c, key, &json!(id))?;
                }
            }
            Ok(())
        }))
    }
    pub fn refresh(&self, id: &str, version: &str, token: &Value) -> Result<bool> {
        let encrypted = self.secret.encrypt(&token.to_string())?;
        Ok(self.execute(
            "UPDATE google_accounts SET token=? WHERE id=? AND version=?",
            &[&encrypted, &id, &version],
        )? == 1)
    }
    pub fn select(&self, id: &str) -> Result<()> {
        ensure!(
            !self.account(id)?.is_null(),
            "Google account is not connected"
        );
        self.put("googleBookingAccountId", &json!(id))
    }
    pub fn disconnect(&self, id: &str) -> Result<()> {
        ensure!(
            !self.account(id)?.is_null(),
            "Google account is not connected"
        );
        let selected = self.setting("googleBookingAccountId", Value::Null)? == id;
        ensure!(
            !selected || self.accounts()?.len() <= 1,
            "Choose another account for new bookings before disconnecting this one."
        );
        self.with(|c| {
            transaction(c, |c| {
                c.execute("DELETE FROM google_accounts WHERE id=?", [id])?;
                if selected {
                    put(c, "googleBookingAccountId", &Value::Null)?;
                }
                Ok(())
            })
        })
    }
    pub fn session(&self) -> Result<String> {
        let token = random(32);
        self.execute(
            "INSERT INTO sessions VALUES (?,?)",
            &[&hash(&token), &iso(now() + 8 * 3_600_000)],
        )?;
        Ok(token)
    }
    pub fn valid_session(&self, raw: &str) -> Result<bool> {
        Ok(!raw.is_empty()
            && self
                .query(
                    "SELECT expires_at FROM sessions WHERE token_hash=?",
                    &[&hash(raw)],
                )?
                .first()
                .and_then(|v| crate::epoch(&text(v, "expires_at")))
                .is_some_and(|t| t > now()))
    }
    pub fn journal(&self, id: &str) -> Result<Value> {
        let mut v=self.query("SELECT request_id AS requestId,source_id AS sourceId,request_hash AS requestHash,state,response FROM jaack_os_booking_changes WHERE request_id=?",&[&id])?.into_iter().next().unwrap_or(Value::Null);
        if !v.is_null() {
            v["response"] = v["response"]
                .as_str()
                .map(serde_json::from_str)
                .transpose()?
                .unwrap_or(Value::Null);
        }
        Ok(v)
    }
    pub fn begin_journal(&self, id: &str, source: &str, request_hash: &str) -> Result<Value> {
        self.with(|c| transaction(c, |c| {
            let mut prior = rows(c,
                "SELECT request_id AS requestId,source_id AS sourceId,request_hash AS requestHash,state,response FROM jaack_os_booking_changes WHERE request_id=?",
                &[&id],
            )?.into_iter().next().unwrap_or(Value::Null);
            if !prior.is_null() {
                ensure!(prior["sourceId"] == source && prior["requestHash"] == request_hash,
                    "Idempotency key already belongs to a different booking change.");
                prior["response"] = prior["response"].as_str()
                    .map(serde_json::from_str).transpose()?.unwrap_or(Value::Null);
                prior["replayed"] = json!(true);
                return Ok(prior);
            }
            let time = iso(now());
            c.execute(
                "INSERT INTO jaack_os_booking_changes (request_id,source_id,request_hash,state,created_at,updated_at) VALUES (?,?,?,'pending',?,?)",
                params![id, source, request_hash, time, time],
            )?;
            Ok(json!({
                "requestId": id, "sourceId": source, "requestHash": request_hash,
                "state": "pending", "response": null, "replayed": false,
            }))
        }))
    }
    pub fn finish_journal(&self, id: &str, state: &str, response: &Value) -> Result<()> {
        self.execute("UPDATE jaack_os_booking_changes SET state=?,response=?,updated_at=? WHERE request_id=?",&[&state,&response.to_string(),&iso(now()),&id])?;
        Ok(())
    }
    pub fn backup(&self, dest: &str) -> Result<()> {
        self.with(|c| {
            let mut out = Connection::open(dest)?;
            rusqlite::backup::Backup::new(c, &mut out)?.run_to_completion(
                64,
                std::time::Duration::from_millis(10),
                None,
            )?;
            Ok(())
        })
    }
}

#[cfg(test)]
mod invite_storage_tests {
    use super::*;

    #[test]
    fn upgrades_add_only_what_the_previous_release_can_ignore() {
        let dir = std::env::temp_dir().join(format!("jev-invites-{}", random(9)));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("previous.sqlite");
        let path = path.to_str().unwrap();
        let previous = Connection::open(path).unwrap();
        previous
            .execute_batch(
                "CREATE TABLE bookings (idempotency_key TEXT PRIMARY KEY,start TEXT NOT NULL,end TEXT NOT NULL,buffer_minutes INTEGER NOT NULL,guest_name TEXT,guest_email TEXT,status TEXT NOT NULL,event_id TEXT,created_at TEXT NOT NULL);
                 INSERT INTO bookings VALUES ('earlier-key','2030-10-07T07:00:00Z','2030-10-07T07:30:00Z',10,'Guest','guest@example.test','confirmed','event','2030-10-01T00:00:00Z');",
            )
            .unwrap();
        let db = Store::open(path, "synthetic-key").unwrap();
        assert_eq!(db.get("earlier-key").unwrap()["inviteId"], Value::Null);
        assert_eq!(db.get("earlier-key").unwrap()["brief"], Value::Null);
        for column in db.query("PRAGMA table_info(bookings)", &[]).unwrap() {
            if column["name"] == "invite_id" || column["name"] == "brief" {
                assert_eq!(column["notnull"], 0);
                assert_eq!(column["dflt_value"], Value::Null);
            }
        }
        // The previous release names its columns, so the new one stays NULL.
        previous
            .execute(
                "INSERT INTO bookings (idempotency_key,start,end,buffer_minutes,status,created_at) VALUES ('later-key','2030-10-08T07:00:00Z','2030-10-08T07:30:00Z',10,'pending','2030-10-01T00:00:00Z')",
                [],
            )
            .unwrap();
        assert_eq!(db.get("later-key").unwrap()["inviteId"], Value::Null);
        Store::open(path, "synthetic-key").unwrap();
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_link_holds_one_live_booking_and_a_refused_claim_leaves_nothing() {
        let db = Store::open(":memory:", "synthetic-key").unwrap();
        let later = iso(now() + 86_400_000);
        db.insert_invite(&json!({"id":"link","guestName":"Guest","topic":"Topic","durationMinutes":30,"skipCaps":false,"createdAt":iso(now()),"expiresAt":later})).unwrap();
        let attempt = |key: &str, hour: u32| json!({"idempotencyKey":key,"start":format!("2030-10-07T{hour:02}:00:00Z"),"end":format!("2030-10-07T{hour:02}:30:00Z"),"bufferMinutes":10});
        let count = || db.query("SELECT COUNT(*) AS n FROM bookings", &[]).unwrap()[0]["n"].clone();
        assert_eq!(
            db.reserve(&attempt("first", 7), Some("link")).unwrap()["inviteId"],
            "link"
        );
        let refused = db.reserve(&attempt("second", 9), Some("link")).unwrap_err();
        assert_eq!(
            refused.to_string(),
            "The booking made with this link is not yet confirmed. Please contact Jaack."
        );
        assert_eq!(count(), 1);
        db.execute(
            "UPDATE bookings SET status='confirmed' WHERE idempotency_key='first'",
            &[],
        )
        .unwrap();
        let refused = db.reserve(&attempt("second", 9), Some("link")).unwrap_err();
        assert_eq!(
            refused.to_string(),
            "This personal link has already been used."
        );
        assert_eq!(count(), 1);
        db.execute(
            "UPDATE bookings SET status='failed' WHERE idempotency_key='first'",
            &[],
        )
        .unwrap();
        db.reserve(&attempt("second", 9), Some("link")).unwrap();
        // The failed attempt cannot take back a link another booking now holds.
        assert!(db.reserve(&attempt("first", 7), Some("link")).is_err());
        assert_eq!(db.get("first").unwrap()["status"], "failed");
        db.execute(
            "UPDATE bookings SET status='cancelled' WHERE idempotency_key='second'",
            &[],
        )
        .unwrap();
        assert_eq!(
            db.reserve(&attempt("first", 7), Some("link")).unwrap()["status"],
            "pending"
        );
        db.execute(
            "UPDATE bookings SET status='cancelled' WHERE idempotency_key='first'",
            &[],
        )
        .unwrap();
        assert!(db.revoke_invite("link").unwrap());
        assert!(db.reserve(&attempt("third", 11), Some("link")).is_err());
        assert!(db.reserve(&attempt("third", 11), Some("unknown")).is_err());
        assert_eq!(count(), 2);
    }
}

#[cfg(test)]
mod booking_type_tests {
    use super::*;

    fn valid() -> Value {
        json!([
            {"id":"personal","label":"Personal","accountId":"owner@example.test","calendarId":"primary","default":true},
            {"id":"team1","label":"Team1","accountId":"team@example.test","calendarId":"work@example.test"}
        ])
    }

    #[test]
    fn accepts_boundaries_and_a_nonfirst_default() {
        assert!(validate_booking_types(&valid()).is_ok());
        let entries: Vec<_> = (0..10)
            .map(|i| {
                json!({
                    "id":format!("type-{i}"),"label":"é".repeat(40),
                    "accountId":"synthetic","calendarId":"primary","default":i == 9
                })
            })
            .collect();
        assert!(validate_booking_types(&json!(entries)).is_ok());
        let mut value = valid();
        value[0]["id"] = json!("a".repeat(32));
        assert!(validate_booking_types(&value).is_ok());
    }

    #[test]
    fn rejects_invalid_lists_and_entries() {
        for value in [
            Value::Null,
            json!({}),
            json!([]),
            json!([null]),
            json!([true]),
            json!(["type"]),
            json!(vec![valid()[0].clone(); 11]),
        ] {
            assert!(validate_booking_types(&value).is_err(), "accepted {value}");
        }
    }

    #[test]
    fn rejects_invalid_or_duplicate_ids() {
        for id in [
            json!(""),
            json!("a".repeat(33)),
            json!("Personal"),
            json!("-a"),
            json!("a_b"),
            json!("café"),
            json!("a\n"),
            json!(42),
            Value::Null,
            json!("team1"),
        ] {
            let mut value = valid();
            value[0]["id"] = id;
            assert!(validate_booking_types(&value).is_err(), "accepted {value}");
        }
    }

    #[test]
    fn rejects_invalid_labels_and_destinations() {
        for label in [
            json!(""),
            json!("é".repeat(41)),
            json!("two\nlines"),
            json!("two\rlines"),
            json!("two\u{2028}lines"),
            json!(42),
            Value::Null,
        ] {
            let mut value = valid();
            value[0]["label"] = label;
            assert!(validate_booking_types(&value).is_err(), "accepted {value}");
        }
        for key in ["accountId", "calendarId"] {
            for invalid in [json!(""), json!(42), Value::Null, json!(false)] {
                let mut value = valid();
                value[0][key] = invalid;
                assert!(validate_booking_types(&value).is_err(), "accepted {value}");
            }
        }
    }

    #[test]
    fn rejects_default_errors_missing_required_fields_and_unknown_keys() {
        let mut value = valid();
        value[0]["default"] = json!(false);
        assert!(validate_booking_types(&value).is_err());
        value = valid();
        value[1]["default"] = json!(true);
        assert!(validate_booking_types(&value).is_err());
        for invalid in [json!("true"), json!(1), Value::Null] {
            value = valid();
            value[0]["default"] = invalid;
            assert!(validate_booking_types(&value).is_err());
        }
        for key in ["id", "label", "accountId", "calendarId", "default"] {
            value = valid();
            value[0].as_object_mut().unwrap().remove(key);
            assert!(
                validate_booking_types(&value).is_err(),
                "accepted missing {key}"
            );
        }
        value = valid();
        value[0]["unknown"] = json!(true);
        assert!(validate_booking_types(&value).is_err());
    }

    #[test]
    fn invalid_stored_json_or_configuration_is_unconfigured() {
        let db = Store::open(":memory:", "synthetic-key").unwrap();
        assert_eq!(db.booking_types().unwrap(), Value::Null);
        db.put("bookingTypes", &valid()).unwrap();
        assert_eq!(db.booking_types().unwrap(), valid());
        db.put("bookingTypes", &json!([])).unwrap();
        assert_eq!(db.booking_types().unwrap(), Value::Null);
        db.execute(
            "UPDATE settings SET value='{' WHERE key='bookingTypes'",
            &[],
        )
        .unwrap();
        assert_eq!(db.booking_types().unwrap(), Value::Null);
    }
}
