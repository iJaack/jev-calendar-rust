//! Personal links: an owner-made page for one named guest and one booking.

use crate::{app::App, array, crypto, epoch, iso, now, text};
use anyhow::{Result, anyhow, ensure};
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
    } else if row["bookingStatus"] == "confirmed" {
        "used"
    } else if row["bookingStatus"] == "pending" {
        "pending"
    } else if epoch(&text(row, "expiresAt")).is_none_or(|t| t <= now()) {
        "expired"
    } else {
        "active"
    }
}

/// Refuses any link that cannot take a new booking. An unconfirmed booking is
/// reported first, so a revoked or expired link never invites a second one.
pub(crate) fn usable(row: &Value) -> Result<()> {
    let refusal = if row["bookingStatus"] == "pending" {
        "pending"
    } else {
        state(row)
    };
    match refusal {
        "active" => Ok(()),
        "used" => Err(anyhow!("This personal link has already been used.")),
        "pending" => Err(anyhow!(
            "The booking made with this link is not yet confirmed. Please contact Jaack."
        )),
        "revoked" => Err(anyhow!("This personal link is no longer active.")),
        _ => Err(anyhow!("This personal link has expired.")),
    }
}

/// A link made for a booking type that is no longer offered cannot book, and
/// must never fall through to another calendar.
fn state_with(row: &Value, types: &[Value]) -> &'static str {
    let offered =
        row["bookingType"].is_null() || types.iter().any(|t| t["id"] == row["bookingType"]);
    match state(row) {
        "active" if !offered => "unavailable",
        other => other,
    }
}

impl App {
    fn offered(&self, row: &Value) -> Result<()> {
        usable(row)?;
        ensure!(
            state_with(row, &self.invite_types()?) == "active",
            "This personal link is no longer available. Please ask Jaack for a new one."
        );
        Ok(())
    }
    /// The link a request names. `None` only when the field is absent: anything
    /// sent in it must verify, so a bad link never falls back to public rules.
    pub(crate) fn invite(&self, input: &Value) -> Result<Option<Value>> {
        let Some(token) = input.get("invite") else {
            return Ok(None);
        };
        let id = crypto::invite_id(&self.secret, token.as_str().unwrap_or(""))?;
        let row = self.db.invite(&id)?;
        ensure!(!row.is_null(), "This personal link is invalid.");
        Ok(Some(row))
    }
    /// The availability request as the server will answer it, and whether it may
    /// go past the load limits. Only a stored link can grant that.
    pub(crate) fn guest_request(&self, input: &Value) -> Result<(Value, bool)> {
        let mut request = input.clone();
        let Some(row) = self.invite(input)? else {
            return Ok((request, false));
        };
        self.offered(&row)?;
        request["durationMinutes"] = row["durationMinutes"].clone();
        Ok((request, row["skipCaps"] == 1))
    }
    /// An invited booking keeps its permission for as long as it exists, so
    /// expiry and revocation are not looked at here.
    pub(crate) fn booking_skips_caps(&self, record: &Value) -> Result<bool> {
        Ok(match record["inviteId"].as_str() {
            Some(id) => self.db.invite(id)?["skipCaps"] == 1,
            None => false,
        })
    }
    pub(crate) fn invite_view(&self, input: &Value) -> Result<Value> {
        let row = self
            .invite(input)?
            .ok_or_else(|| anyhow!("This personal link is invalid."))?;
        self.offered(&row)?;
        Ok(
            json!({"guestName":row["guestName"],"topic":row["topic"],"durationMinutes":row["durationMinutes"],"bookingTypeLabel":Self::type_label(&self.invite_types()?, &row["bookingType"]),"expiresAt":row["expiresAt"]}),
        )
    }
    /// A booking request with everything the link decides taken from the link.
    /// `prior` is the booking already stored under this request key, if any.
    pub(crate) fn invited_booking(
        &self,
        row: &Value,
        input: &Value,
        prior: &Value,
    ) -> Result<Value> {
        // Replaying a booking this link already made needs no usable link.
        let replay = prior["inviteId"] == row["id"]
            && (prior["status"] == "confirmed" || prior["status"] == "pending");
        if !replay {
            self.offered(row)?;
        }
        let length = epoch(&text(input, "end"))
            .zip(epoch(&text(input, "start")))
            .map(|(end, start)| end - start);
        ensure!(
            length == row["durationMinutes"].as_i64().map(|m| m * 60_000),
            "Invalid booking request"
        );
        // A replay is compared with what was stored; a new booking must answer.
        ensure!(
            replay || !input["brief"].is_null(),
            "Say what we should decide"
        );
        let mut request = input.clone();
        request["durationMinutes"] = row["durationMinutes"].clone();
        request["bookingType"] = row["bookingType"].clone();
        let title = &input["meetingTitle"];
        if title.is_null() || title.as_str().is_some_and(|t| t.trim().is_empty()) {
            request["meetingTitle"] = row["topic"].clone();
        }
        Ok(request)
    }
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
        json!({"id":row["id"],"guestName":row["guestName"],"topic":row["topic"],"durationMinutes":row["durationMinutes"],"bookingType":row["bookingType"],"bookingTypeLabel":Self::type_label(types, &row["bookingType"]),"skipCaps":row["skipCaps"] == 1,"createdAt":row["createdAt"],"expiresAt":row["expiresAt"],"state":state_with(row, types),"bookingPending":row["bookingStatus"] == "pending","link":format!("{}/#i={token}", self.origin)})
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
