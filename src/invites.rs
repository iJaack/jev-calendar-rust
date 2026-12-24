//! Personal links: an owner-made page for one named guest and one booking.

use crate::{app::App, array, crypto, epoch, iso, now, text};
use anyhow::{Result, ensure};
use serde_json::{Value, json};

const LIFETIME_MS: i64 = 14 * 86_400_000;

fn line(input: &Value, key: &str, max: usize, message: &'static str) -> Result<String> {
    let raw = input[key].as_str().unwrap_or("");
    let value = raw.trim();
    ensure!(
        !value.is_empty()
            && value.chars().count() <= max
            // The topic becomes the meeting title, which is limited in UTF-16 units.
            && value.encode_utf16().count() <= 200
            && !raw
                .chars()
                .any(|c| c.is_control() || matches!(c, '\u{2028}' | '\u{2029}')),
        message
    );
    Ok(value.to_owned())
}

fn state(row: &Value) -> &'static str {
    if !row["revokedAt"].is_null() {
        "revoked"
    } else if row["used"] == 1 {
        "used"
    } else if epoch(&text(row, "expiresAt")).is_none_or(|t| t <= now()) {
        "expired"
    } else {
        "active"
    }
}

impl App {
    /// Configured types as far as pages may know them: never the destination calendar.
    fn invite_types(&self) -> Result<Vec<Value>> {
        Ok(array(&self.booking_types()?)
            .iter()
            .map(|t| json!({"id":t["id"],"label":t["label"],"default":t["default"] == true}))
            .collect())
    }
    fn type_label(types: &[Value], id: &Value) -> Value {
        types
            .iter()
            .find(|t| !id.is_null() && t["id"] == *id)
            .map_or(Value::Null, |t| t["label"].clone())
    }
    fn owner_invite(&self, row: &Value, types: &[Value]) -> Value {
        let token = crypto::invite_token(&self.secret, &text(row, "id"));
        json!({"id":row["id"],"guestName":row["guestName"],"topic":row["topic"],"durationMinutes":row["durationMinutes"],"bookingType":row["bookingType"],"bookingTypeLabel":Self::type_label(types, &row["bookingType"]),"skipCaps":row["skipCaps"] == 1,"createdAt":row["createdAt"],"expiresAt":row["expiresAt"],"state":state(row),"link":format!("{}/#i={token}", self.origin)})
    }
    pub(crate) fn invites(&self) -> Result<Value> {
        let types = self.invite_types()?;
        let invites: Vec<_> = self
            .db
            .invites()?
            .iter()
            .map(|row| self.owner_invite(row, &types))
            .collect();
        Ok(json!({"invites":invites,"bookingTypes":types}))
    }
    pub(crate) fn create_invite(&self, input: &Value) -> Result<Value> {
        let name = line(
            input,
            "guestName",
            80,
            "Enter a name of 1 to 80 characters on one line",
        )?;
        let topic = line(
            input,
            "topic",
            120,
            "Enter a topic of 1 to 120 characters on one line",
        )?;
        let duration = input["durationMinutes"]
            .as_i64()
            .filter(|d| [30, 45, 60].contains(d));
        ensure!(
            duration.is_some(),
            "Choose a length of 30, 45 or 60 minutes"
        );
        let types = self.invite_types()?;
        let booking_type = &input["bookingType"];
        ensure!(
            if types.is_empty() {
                booking_type.is_null()
            } else {
                types.iter().any(|t| t["id"] == *booking_type)
            },
            "Unknown booking type"
        );
        ensure!(
            input["skipCaps"].is_boolean(),
            "Choose whether the link can go past load limits"
        );
        let id = crypto::random(12);
        let time = now();
        self.db.insert_invite(&json!({"id":id,"guestName":name,"topic":topic,"durationMinutes":duration,"bookingType":booking_type,"skipCaps":input["skipCaps"],"createdAt":iso(time),"expiresAt":iso(time + LIFETIME_MS)}))?;
        Ok(self.owner_invite(&self.db.invite(&id)?, &types))
    }
}
