use crate::{array, epoch, iso, number, text};
use anyhow::{Result, anyhow, ensure};
use chrono::{Datelike, Duration, NaiveDate, TimeZone, Timelike, Utc};
use chrono_tz::Tz;
use serde_json::{Value, json};

pub fn valid_zone(z: &str) -> bool {
    z.parse::<Tz>().is_ok()
}
pub fn date(ms: i64, z: &str) -> Result<String> {
    let zone: Tz = z.parse().map_err(|_| anyhow!("Invalid time zone"))?;
    Ok(Utc
        .timestamp_millis_opt(ms)
        .single()
        .ok_or_else(|| anyhow!("Invalid date"))?
        .with_timezone(&zone)
        .format("%Y-%m-%d")
        .to_string())
}
pub fn shift(day: &str, n: i64) -> Result<String> {
    Ok(
        (chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d")? + Duration::days(n))
            .format("%Y-%m-%d")
            .to_string(),
    )
}
pub fn weekday(day: &str) -> Result<u32> {
    Ok(chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d")?
        .weekday()
        .num_days_from_sunday())
}
pub fn monday(day: &str) -> Result<String> {
    shift(day, -i64::from((weekday(day)? + 6) % 7))
}
// Anonymous Gregorian computus.
fn easter(year: i32) -> Option<NaiveDate> {
    let a = year % 19;
    let (b, c) = (year / 100, year % 100);
    let h = (19 * a + b - b / 4 - (b - (b + 8) / 25 + 1) / 3 + 15) % 30;
    let l = (32 + 2 * (b % 4) + 2 * (c / 4) - h - c % 4) % 7;
    let m = (a + 11 * h + 22 * l) / 451;
    let n = h + l - 7 * m + 114;
    NaiveDate::from_ymd_opt(year, (n / 31) as u32, (n % 31 + 1) as u32)
}
/// Italian public holidays. Saint Francis (4 October) applies from 2026.
pub fn italian_holiday(day: NaiveDate) -> bool {
    matches!(
        (day.month(), day.day()),
        (1, 1 | 6) | (4, 25) | (5, 1) | (6, 2) | (8, 15) | (11, 1) | (12, 8 | 25 | 26)
    ) || (day.month() == 10 && day.day() == 4 && day.year() >= 2026)
        || easter(day.year()).and_then(|d| d.succ_opt()) == Some(day)
}
fn civil_date(day: &str) -> Option<NaiveDate> {
    let shaped = day.len() == 10
        && day.bytes().enumerate().all(|(i, b)| {
            if i == 4 || i == 7 {
                b == b'-'
            } else {
                b.is_ascii_digit()
            }
        });
    shaped
        .then(|| NaiveDate::parse_from_str(day, "%Y-%m-%d").ok())
        .flatten()
}
/// Whether the owner settings close this host civil date to new meetings.
pub fn closed_day(day: &str, settings: &Value) -> bool {
    (settings["observeHolidays"] != false && civil_date(day).is_some_and(italian_holiday))
        || settings["closedDates"]
            .as_array()
            .is_some_and(|dates| dates.iter().any(|d| d == day))
}
/// Validates the owner's closed dates and returns them sorted and unique.
pub fn closed_dates(v: &Value) -> Result<Vec<String>> {
    let list = v
        .as_array()
        .ok_or_else(|| anyhow!("Closed dates must be a list"))?;
    let mut dates = list
        .iter()
        .map(|d| {
            d.as_str()
                .filter(|d| civil_date(d).is_some())
                .map(str::to_owned)
                .ok_or_else(|| anyhow!("Closed dates must be real dates written as YYYY-MM-DD"))
        })
        .collect::<Result<Vec<_>>>()?;
    dates.sort();
    dates.dedup();
    ensure!(dates.len() <= 366, "Use at most 366 closed dates");
    Ok(dates)
}
pub fn zoned(day: &str, hour: f64, z: &str) -> Result<i64> {
    let zone: Tz = z.parse().map_err(|_| anyhow!("Invalid time zone"))?;
    let target = chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d")?
        .and_hms_opt(0, 0, 0)
        .ok_or_else(|| anyhow!("Invalid date"))?
        + Duration::milliseconds((hour * 3_600_000.0) as i64);
    // Match the existing ICU offset iteration, including ambiguous local hours.
    let target_ms = target.and_utc().timestamp_millis();
    let mut guess = target_ms;
    for _ in 0..3 {
        let local = Utc
            .timestamp_millis_opt(guess)
            .single()
            .ok_or_else(|| anyhow!("Invalid date"))?
            .with_timezone(&zone);
        let represented = local.naive_local().and_utc().timestamp_millis();
        guess += target_ms - represented;
    }
    Ok(guess)
}
pub fn overlaps(a: &str, b: &str, v: &Value) -> bool {
    match (
        epoch(a),
        epoch(b),
        epoch(&text(v, "start")),
        epoch(&text(v, "end")),
    ) {
        (Some(a), Some(b), Some(x), Some(y)) => a < y && b > x,
        _ => false,
    }
}
pub fn constraint(start: &str, end: &str, busy: &[Value], buffer: f64) -> Option<&'static str> {
    let (a, b) = match (epoch(start), epoch(end)) {
        (Some(a), Some(b)) if b > a => (a, b),
        _ => return Some("invalid_interval"),
    };
    for item in busy {
        if let (Some(x), Some(y)) = (epoch(&text(item, "start")), epoch(&text(item, "end"))) {
            let before = buffer.max(0.0).max(number(item, "beforeBufferMinutes")) * 60_000.0;
            let after = buffer.max(0.0).max(number(item, "afterBufferMinutes")) * 60_000.0;
            if (a as f64) < y as f64 + after && (b as f64) > x as f64 - before {
                return Some(if a < y && b > x {
                    "busy"
                } else {
                    "required_buffer"
                });
            }
        }
    }
    None
}
pub fn candidates(v: &Value) -> Result<Vec<Value>> {
    let day = text(v, "day");
    let zone = if v["zone"].is_string() {
        text(v, "zone")
    } else {
        "UTC".into()
    };
    if (number(v, "durationMinutes") * 60_000.0) as i64 <= 0 {
        return Ok(vec![]);
    }
    let start = zoned(&day, number(&v["hours"], "start"), &zone)?;
    let end = zoned(&day, number(&v["hours"], "end"), &zone)?;
    Ok(window_candidates(v, start, end))
}

// Shared UTC window generator: travel can clip local workdays at exact flight
// instants without converting them back into fractional local wall-clock hours.
pub(crate) fn window_candidates(v: &Value, start: i64, end: i64) -> Vec<Value> {
    let duration = (number(v, "durationMinutes") * 60_000.0) as i64;
    let buffer = (number(v, "bufferMinutes").max(0.0) * 60_000.0) as i64;
    if duration <= 0 {
        return vec![];
    }
    // `exact` asks only whether one already held time still passes every rule.
    let exact = v["exact"]["start"]
        .as_str()
        .and_then(epoch)
        .zip(v["exact"]["end"].as_str().and_then(epoch));
    let (start, end) = exact.map_or((start, end), |(a, b)| (start.max(a), end.min(b)));
    let mut cursor = start;
    let cutoff = v["notBefore"].as_i64().unwrap_or(i64::MIN);
    let limit = v["limit"].as_u64().unwrap_or(12) as usize;
    let mut intervals: Vec<_> = array(&v["busy"])
        .iter()
        .filter_map(|x| Some((epoch(&text(x, "start"))?, epoch(&text(x, "end"))?)))
        .collect();
    intervals.sort_by_key(|x| x.0);
    let mut out = vec![];
    for (a, b) in intervals
        .into_iter()
        .chain(std::iter::once((end + buffer, i64::MIN)))
    {
        while cursor + duration <= (a - buffer).min(end) && out.len() < limit {
            if cursor >= cutoff {
                out.push(json!({"start":iso(cursor),"end":iso(cursor+duration)}))
            }
            cursor += duration;
        }
        cursor = cursor.max(b.saturating_add(buffer));
    }
    out
}
pub fn bucket(start: &str, z: &str) -> Result<String> {
    let zone: Tz = z.parse()?;
    let d = Utc
        .timestamp_millis_opt(epoch(start).ok_or_else(|| anyhow!("Invalid date"))?)
        .single()
        .ok_or_else(|| anyhow!("Invalid date"))?
        .with_timezone(&zone);
    Ok(format!("{}:{}", d.format("%a"), d.hour() / 2))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn clamps_to_workday_end() {
        let v = json!({"day":"2030-10-07","zone":"Europe/Rome","durationMinutes":30,"bufferMinutes":10,"hours":{"start":9,"end":18},"limit":96,"busy":[{"start":"2030-10-07T20:00:00.000Z","end":"2030-10-07T21:00:00.000Z"}]});
        let c = candidates(&v).unwrap();
        assert!(c.iter().all(|s| epoch(&text(s, "end")).unwrap()
            <= zoned("2030-10-07", 18.0, "Europe/Rome").unwrap()));
    }
    #[test]
    fn italian_holidays_follow_the_civil_calendar() {
        let holiday = |d: &str| italian_holiday(civil_date(d).unwrap());
        for day in [
            "2027-01-01",
            "2027-01-06",
            "2027-04-25",
            "2027-05-01",
            "2027-06-02",
            "2027-08-15",
            "2027-10-04",
            "2027-11-01",
            "2027-12-08",
            "2027-12-25",
            "2027-12-26",
            // Easter Mondays, including the earliest and latest kinds of Easter.
            "2025-04-21",
            "2026-04-06",
            "2027-03-29",
            "2030-04-22",
            "2038-04-26",
            "2026-10-04",
        ] {
            assert!(holiday(day), "{day}");
        }
        for day in [
            "2025-10-04",
            "2027-03-28",
            "2027-03-30",
            "2027-12-24",
            "2027-12-31",
        ] {
            assert!(!holiday(day), "{day}");
        }
    }
    #[test]
    fn closed_days_combine_holidays_and_owner_dates() {
        let settings = json!({"observeHolidays":true,"closedDates":["2027-03-03"]});
        assert!(closed_day("2027-03-03", &settings));
        assert!(closed_day("2027-12-25", &settings));
        assert!(!closed_day("2027-03-04", &settings));
        assert!(!closed_day("2027-12-25", &json!({"observeHolidays":false})));
        assert!(closed_day("2027-12-25", &json!({})));
    }
    #[test]
    fn closed_dates_are_strict_sorted_and_bounded() {
        assert_eq!(
            closed_dates(&json!(["2027-03-03", "2027-01-02", "2027-03-03"])).unwrap(),
            ["2027-01-02", "2027-03-03"]
        );
        for bad in [
            json!("2027-03-03"),
            json!([1]),
            json!(["2027-3-3"]),
            json!(["2027-02-30"]),
            json!([" 2027-03-03"]),
            json!(null),
        ] {
            assert!(closed_dates(&bad).is_err(), "{bad}");
        }
        let many = |n: i64| {
            json!(
                (0..n)
                    .map(|i| shift("2027-01-01", i).unwrap())
                    .collect::<Vec<_>>()
            )
        };
        assert_eq!(closed_dates(&many(366)).unwrap().len(), 366);
        assert!(closed_dates(&many(367)).is_err());
    }
    #[test]
    fn boundary_includes_exact_notice() {
        let t = zoned("2030-10-07", 9.0, "Europe/Rome").unwrap();
        assert_eq!(date(t, "Asia/Tokyo").unwrap(), "2030-10-07");
        assert!(constraint(&iso(t), &iso(t), &[], 0.0).is_some());
    }
}
