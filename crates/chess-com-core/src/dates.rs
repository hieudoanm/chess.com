//! Date math without chrono — ports the helpers used by the Rust `.mars`
//! notebooks (`packages/landing/mars/posts/rust/*.mars`). All timestamps are
//! Unix seconds (UTC); day/hour/month buckets are UTC, matching the notebooks.

/// Weekday names indexed by [`weekday`] (0 = Monday).
pub const WEEKDAYS: [&str; 7] = [
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
    "Sunday",
];

/// Broken-down UTC date/time.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct DateTime {
    pub year: i64,
    pub month: u32,
    pub day: u32,
    pub hour: u32,
    pub minute: u32,
    pub second: u32,
}

/// Howard Hinnant's civil-from-days algorithm — no chrono needed.
pub fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, m as u32, d as u32)
}

/// Unix seconds → broken-down UTC datetime.
pub fn ymd_hms(ts: i64) -> DateTime {
    let days = ts.div_euclid(86400);
    let secs = ts.rem_euclid(86400);
    let (year, month, day) = civil_from_days(days);
    DateTime {
        year,
        month,
        day,
        hour: (secs / 3600) as u32,
        minute: ((secs % 3600) / 60) as u32,
        second: (secs % 60) as u32,
    }
}

/// Weekday index for a Unix timestamp (0 = Monday; 1970-01-01 was Thursday).
pub fn weekday(ts: i64) -> usize {
    ((ts.div_euclid(86400) + 3).rem_euclid(7)) as usize
}

/// `YYYY-MM-DD` for a Unix timestamp.
pub fn fmt_date(ts: i64) -> String {
    let dt = ymd_hms(ts);
    format!("{:04}-{:02}-{:02}", dt.year, dt.month, dt.day)
}

/// `YYYY-MM` month key for a Unix timestamp.
pub fn month_key(ts: i64) -> String {
    let dt = ymd_hms(ts);
    format!("{:04}-{:02}", dt.year, dt.month)
}

/// Whether a timestamp falls inside the given calendar year (UTC).
pub fn in_year(ts: i64, year: i64) -> bool {
    ymd_hms(ts).year == year
}
