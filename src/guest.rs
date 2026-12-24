//! Stable codes for the errors a guest can meet. Pages translate the code;
//! the `error` text beside it is unchanged for existing clients.

pub(crate) fn code(message: &str) -> Option<&'static str> {
    Some(match message {
        "Calendar is refreshing. Please try again shortly." => "calendar_refreshing",
        "Google Calendar is not connected"
        | "Calendar unavailable"
        | "Unable to check every Google calendar. Please try again later."
        | "Unable to read every Google calendar event."
        | "No Google calendars are available. Reconnect Google Calendar."
        | "Google connections changed. Please try again."
        | "A Google connection needs attention. Reconnect it in the private dashboard."
        | "Reconnect Google in the private dashboard."
        | "Choose an account for new bookings in the private dashboard" => "calendar_unavailable",
        m if m.starts_with("Google Calendar failed (") => "calendar_unavailable",
        "Invalid booking request"
        | "Invalid request"
        | "Invalid JSON"
        | "Request too large"
        | "JSON required"
        | "Invalid month"
        | "Invalid date"
        | "Invalid time zone"
        | "Invalid calendar range"
        | "A strong idempotency key is required"
        | "Booking type must be text"
        | "The answer must be text"
        | "Meeting title must be text"
        | "Choose cancel or reschedule." => "invalid_request",
        "A valid name and email are required" => "guest_details",
        "Meeting title must be 200 characters or fewer" => "title_too_long",
        "Meeting title must be a single line" => "title_single_line",
        "Say what we should decide" => "brief_required",
        "The answer must be 240 characters or fewer" => "brief_too_long",
        "The answer must be a single line" => "brief_single_line",
        "Unknown booking type" => "unknown_type",
        "That slot is no longer available"
        | "That time is no longer available. Choose another time."
        | "Booking conflict"
        | "Booking conflict: busy"
        | "Booking must be in the future"
        | "Choose a future meeting time." => "slot_unavailable",
        "This booking was cancelled. Start a new booking instead." => "booking_cancelled",
        "Booking request key already used for a different request" => "request_reused",
        "Booking account changed. Please choose the slot again." => "account_changed",
        "An earlier creation needs reconciliation before it can be retried."
        | "The pending event changed in Google Calendar. Contact Jaack."
        | "This event was changed in Google Calendar. Please contact Jaack to manage it."
        | "The calendar for this meeting is disconnected. Please contact Jaack."
        | "The booking type calendar is unavailable or not writable. Please contact Jaack." => {
            "contact_jaack"
        }
        "Booking creation could not be confirmed. Retry the same request; its identity has been saved." => {
            "creation_unconfirmed"
        }
        "This meeting link is invalid. Open the link from your calendar invitation." => {
            "link_invalid"
        }
        "This meeting link is no longer available. Please contact Jaack."
        | "This meeting is no longer available." => "link_unavailable",
        "This personal link is invalid." => "invite_invalid",
        "This personal link has expired." => "invite_expired",
        "This personal link is no longer active." => "invite_revoked",
        "This personal link has already been used." => "invite_used",
        "The booking made with this link is not yet confirmed. Please contact Jaack." => {
            "invite_pending"
        }
        "This personal link is no longer available. Please ask Jaack for a new one." => {
            "invite_unavailable"
        }
        "This meeting has been cancelled." => "meeting_cancelled",
        "This meeting has already started. Please contact Jaack for changes." => "meeting_started",
        "Finish the pending change before choosing another time."
        | "An earlier change is awaiting confirmation. Use Retry to finish it." => "change_pending",
        "This meeting changed. Reload it before trying again."
        | "This booking changed. Reload it before trying again." => "meeting_changed",
        "Keep the original meeting length when rescheduling." => "keep_length",
        "Unable to verify this meeting. Please try again."
        | "Google did not return an event version. Please try again." => "verify_failed",
        "The calendar could not accept this change. Reload and try again, or contact Jaack." => {
            "change_refused"
        }
        "The change could not be confirmed. Reload this page and use Retry; your request has been saved." => {
            "change_unconfirmed"
        }
        "Too many requests. Please try again later." => "rate_limited",
        "Booking service temporarily unavailable" => "service_unavailable",
        _ => return None,
    })
}
