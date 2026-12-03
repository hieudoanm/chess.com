//! chess.com public-API client — profile resolution, archive listing, and
//! parallel archive fetches. Ports the fetch cells of the Rust `.mars`
//! notebooks (`ureq` + `serde_json`, `std::thread::scope` parallelism,
//! chess.com requires a User-Agent header).

use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

use anyhow::{Context, Result, bail};
use chess_com_core::{Play, archive_urls_for_year, plays_from_archive, ymd_hms};
use serde_json::Value;

pub const BASE: &str = "https://api.chess.com/pub";
pub const USER_AGENT: &str = "chess-com-cli/0.1";
/// Parallel archive fetches (matches the notebooks' `MAX_WORKERS`).
const MAX_WORKERS: usize = 8;

fn get_json(url: &str) -> Result<Value> {
    let resp = ureq::get(url)
        .set("User-Agent", USER_AGENT)
        .timeout(Duration::from_secs(60))
        .call()
        .with_context(|| format!("GET {url}"))?;
    resp.into_json::<Value>()
        .with_context(|| format!("decode {url}"))
}

fn jstr<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k).and_then(|x| x.as_str()).unwrap_or("")
}

/// Fetch `GET /player/{user}` and return the profile JSON.
pub fn profile(user: &str) -> Result<Value> {
    get_json(&format!("{BASE}/player/{user}"))
}

/// Canonical username from a profile payload (falls back to the input).
pub fn canonical_username(profile: &Value, fallback: &str) -> String {
    let name = jstr(profile, "username");
    if name.is_empty() {
        fallback.to_string()
    } else {
        name.to_string()
    }
}

/// All monthly archive URLs for a canonical username, sorted.
pub fn archive_urls(canonical: &str) -> Result<Vec<String>> {
    let resp = get_json(&format!("{BASE}/player/{canonical}/games/archives"))?;
    let mut urls: Vec<String> = resp
        .get("archives")
        .and_then(|a| a.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|u| u.as_str().map(String::from))
                .collect()
        })
        .unwrap_or_default();
    urls.sort();
    Ok(urls)
}

/// Everything needed for one Wrapped run.
pub struct FetchedYear {
    pub canonical: String,
    pub plays: Vec<Play>,
    pub archives_in_year: usize,
    pub total_archives: usize,
}

/// Resolve the profile, list archives, and fetch every archive in `year`
/// in parallel — the notebook's fetch pipeline as a single call.
pub fn fetch_year(user: &str, year: i64) -> Result<FetchedYear> {
    let prof = profile(user)?;
    let canonical = canonical_username(&prof, user);

    let all = archive_urls(&canonical)?;
    let urls = archive_urls_for_year(&all, year);
    let archives_in_year = urls.len();

    let user_lower = canonical.to_lowercase();
    let counter = AtomicUsize::new(0);
    let results: Vec<std::sync::Mutex<Option<Vec<Play>>>> =
        urls.iter().map(|_| std::sync::Mutex::new(None)).collect();
    let n = urls.len();
    std::thread::scope(|s| {
        for _ in 0..MAX_WORKERS.min(n.max(1)) {
            s.spawn(|| {
                loop {
                    let i = counter.fetch_add(1, Ordering::Relaxed);
                    if i >= n {
                        break;
                    }
                    let plays = match get_json(&urls[i]) {
                        Ok(data) => plays_from_archive(&data, &user_lower),
                        Err(_) => Vec::new(),
                    };
                    *results[i].lock().unwrap() = Some(plays);
                }
            });
        }
    });

    let mut plays = Vec::new();
    for cell in results {
        if let Some(p) = cell.into_inner().unwrap() {
            plays.extend(p);
        }
    }
    plays.sort_by_key(|p| p.ts);

    Ok(FetchedYear {
        canonical,
        plays,
        archives_in_year,
        total_archives: all.len(),
    })
}

/// Current UTC calendar year (for `--year` defaults).
pub fn current_year() -> i64 {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    ymd_hms(secs).year
}

/// ISO-8601 UTC timestamp for `generated_at` payload fields.
pub fn iso_now() -> String {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    let dt = ymd_hms(secs);
    format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}+00:00",
        dt.year, dt.month, dt.day, dt.hour, dt.minute, dt.second
    )
}

/// Validate a username/year pair without fetching archives — used by
/// `doctor`'s light mode. Errors when the profile can't be resolved.
pub fn check_user(user: &str) -> Result<(String, String)> {
    let prof = profile(user)?;
    let canonical = canonical_username(&prof, user);
    let name = jstr(&prof, "name").to_string();
    if canonical.is_empty() {
        bail!("profile for '{user}' has no username");
    }
    Ok((canonical, name))
}
