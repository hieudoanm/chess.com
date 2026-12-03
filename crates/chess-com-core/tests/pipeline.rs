//! End-to-end tests: archive JSON → plays → WrappedReport → renderers.
//! Fixture mirrors the chess.com archive shape used by the `.mars` notebooks.

use chess_com_core::*;
use serde_json::{Value, json};

const USER: &str = "TestPlayer";

#[allow(clippy::too_many_arguments)]
fn game(
    end_time: i64,
    white_user: &str,
    black_user: &str,
    white_result: &str,
    black_result: &str,
    time_control: &str,
    eco: &str,
    rated: bool,
) -> Value {
    json!({
        "url": "https://www.chess.com/game/live/123",
        "time_control": time_control,
        "end_time": end_time,
        "rated": rated,
        "eco": eco,
        "white": {
            "username": white_user,
            "rating": 1500,
            "result": white_result,
            "title": "",
        },
        "black": {
            "username": black_user,
            "rating": 1400,
            "result": black_result,
            "title": "GM",
        },
    })
}

/// 2025-01-15T12:00:00Z and a few neighbours.
const JAN_15: i64 = 1736942400;
const JAN_16: i64 = JAN_15 + 86400;

fn archive(games: Vec<Value>) -> Value {
    json!({ "games": games, "meta": { "page": 1 } })
}

fn fixture() -> Vec<Play> {
    // TestPlayer (white) beats Nemesis (black) twice, draws once, loses once.
    // Also one game vs Other (black side) and one game not involving the user.
    let games = vec![
        game(
            JAN_15,
            USER,
            "Nemesis",
            "win",
            "checkmated",
            "600+0",
            "/opening/queens-pawn-opening/",
            true,
        ),
        game(
            JAN_15 + 3600,
            "Nemesis",
            USER,
            "resigned",
            "win",
            "600+0",
            "/opening/queens-pawn-opening/",
            true,
        ),
        game(
            JAN_15 + 7200,
            USER,
            "Nemesis",
            "agreed",
            "draw",
            "180+2",
            "",
            true,
        ),
        game(
            JAN_15 + 10800,
            "Nemesis",
            USER,
            "timeout",
            "checkmated",
            "180+2",
            "/opening/modern-defense/",
            true,
        ),
        game(
            JAN_16,
            USER,
            "Other",
            "win",
            "resigned",
            "86400+0",
            "/opening/queens-pawn-opening/",
            false,
        ),
        game(
            JAN_16 + 60,
            "StrangerA",
            "StrangerB",
            "win",
            "resigned",
            "600+0",
            "",
            true,
        ),
    ];
    plays_from_archive(&archive(games), USER)
}

#[test]
fn speed_buckets_match_notebook_thresholds() {
    assert_eq!(speed_of("60+0"), Speed::Bullet);
    assert_eq!(speed_of("180+2"), Speed::Blitz);
    assert_eq!(speed_of("600+0"), Speed::Rapid);
    assert_eq!(speed_of("900+0"), Speed::Daily);
    assert_eq!(speed_of("86400+0"), Speed::Daily);
    // "1/86400"-style controls aren't all digits → "-" (notebook behaviour)
    assert_eq!(speed_of("1/86400"), Speed::Unknown);
    assert_eq!(speed_of(""), Speed::Unknown);
    assert_eq!(speed_of("correspondence"), Speed::Unknown);
    assert_eq!(speed_of("3+2"), Speed::Bullet);
}

#[test]
fn outcome_for_uses_draw_result_set() {
    assert_eq!(outcome_for("win"), Outcome::Win);
    for d in DRAW_RESULTS {
        assert_eq!(outcome_for(d), Outcome::Draw, "{d}");
    }
    assert_eq!(outcome_for("checkmated"), Outcome::Loss);
    assert_eq!(outcome_for("resigned"), Outcome::Loss);
    assert_eq!(outcome_for("timeout"), Outcome::Loss);
    assert_eq!(outcome_for("abandoned"), Outcome::Loss);
}

#[test]
fn opening_name_decodes_eco_slug() {
    assert_eq!(
        opening_name("/opening/modern-defense/").as_deref(),
        Some("Modern Defense")
    );
    assert_eq!(opening_name(""), None);
    assert_eq!(opening_name("/"), None);
}

#[test]
fn archive_urls_filter_by_year() {
    let urls = vec![
        "https://api.chess.com/pub/player/x/games/archives/2024/01/".to_string(),
        "https://api.chess.com/pub/player/x/games/archives/2025/12/".to_string(),
        "https://api.chess.com/pub/player/x/games/archives/20251/01/".to_string(),
    ];
    let got = archive_urls_for_year(&urls, 2025);
    assert_eq!(got, vec![urls[1].clone()]);
}

#[test]
fn analyze_builds_full_report() {
    let plays = fixture();
    assert_eq!(plays.len(), 5, "stranger game must be skipped");
    let report = analyze(&plays, "TestPlayer", 2025, "2025-12-31T00:00:00+00:00");

    assert_eq!(report.format_version, 1);
    assert_eq!(report.player, "TestPlayer");
    assert_eq!(report.totals.games, 5);
    // W/D/L: games vs Nemesis (W,D,L,L from TestPlayer's view: win, win, draw, loss)
    // plus win vs Other = 3W / 1D / 1L
    assert_eq!(report.totals.wins, 3);
    assert_eq!(report.totals.draws, 1);
    assert_eq!(report.totals.losses, 1);
    assert!((report.totals.score - 0.7).abs() < 1e-9);
    assert_eq!(report.totals.unique_opponents, 2);
    assert_eq!(report.totals.rated_games, 4);
    // TestPlayer sat on the white side in games 1, 3 and 5.
    assert_eq!(report.totals.white_games, 3);

    // Ratings follow play order: white games 1500, black games 1400.
    assert_eq!(report.rating.min, Some(1400));
    assert_eq!(report.rating.max, Some(1500));
    assert_eq!(report.rating.start, Some(1500));
    assert_eq!(report.rating.end, Some(1500));

    // Streaks: plays sorted by ts → W W D L W → longest win 2, longest loss 1
    assert_eq!(report.streaks.longest_win, 2);
    assert_eq!(report.streaks.longest_loss, 1);

    // Nemesis: 4 games vs Nemesis, 1 loss... wait — Nemesis has losses=1 only.
    // Actually TestPlayer lost once to Nemesis; Other lost 0.
    let nemesis = report.opponents.nemesis.as_ref().expect("nemesis card");
    assert_eq!(nemesis.username, "Nemesis");
    assert_eq!(nemesis.games, 4);
    assert_eq!(nemesis.losses, 1);

    let top = report
        .opponents
        .top_opponent
        .as_ref()
        .expect("top opponent");
    assert_eq!(top.username, "Nemesis");
    assert_eq!(top.games, 4);

    // Favourite opening: Queen's Pawn Opening (3 games; slug has no apostrophe)
    let fav = report.openings.favorite.as_ref().expect("favorite opening");
    assert_eq!(fav.name, "Queens Pawn Opening");
    assert_eq!(fav.games, 3);

    // Speeds: rapid 2, blitz 2, daily 1 — tie goes to "blitz" alphabetically
    assert_eq!(report.speeds.mix.rapid, 2);
    assert_eq!(report.speeds.mix.blitz, 2);
    assert_eq!(report.speeds.mix.daily, 1);
    assert_eq!(
        report.speeds.favorite.as_ref().map(|e| e.name.as_str()),
        Some("blitz")
    );

    // Calendar: busiest day is 2025-01-15 (4 games)
    assert_eq!(report.calendar.busiest_day.as_deref(), Some("2025-01-15"));
    assert_eq!(report.calendar.busiest_day_games, 4);
    assert_eq!(report.calendar.top_month, "2025-01");

    // Months: single month row
    assert_eq!(report.months.len(), 1);
    assert_eq!(report.months[0].month, "2025-01");
    assert_eq!(report.months[0].games, 5);

    // Summary payload mirrors key fields
    let summary = report.summary();
    assert_eq!(summary.player, "TestPlayer");
    assert_eq!(summary.totals.games, 5);
    assert!(summary.favorite_opening.is_some());
    assert!(summary.nemesis.is_some());
}

#[test]
fn analyze_filters_other_years() {
    let plays = fixture();
    let report = analyze(&plays, "TestPlayer", 2024, "");
    assert_eq!(report.totals.games, 0);
    assert!(report.opponents.top_opponent.is_none());
    assert!(report.months.is_empty());
    assert!(report.calendar.busiest_day.is_none());
}

#[test]
fn payload_serializes_to_notebook_shape() {
    let report = analyze(&fixture(), "TestPlayer", 2025, "2025-12-31T00:00:00+00:00");
    let v: Value = serde_json::to_value(&report).unwrap();
    assert_eq!(v["format_version"], 1);
    assert_eq!(v["player"], "TestPlayer");
    assert_eq!(v["totals"]["games"], 5);
    assert_eq!(v["totals"]["score"], 0.7);
    assert!(v["opponents"]["rival"].is_null() || v["opponents"]["rival"].is_object());
    assert_eq!(v["speeds"]["mix"]["-"], 0);
    assert_eq!(v["months"][0]["month"], "2025-01");

    let s: Value = serde_json::to_value(report.summary()).unwrap();
    assert_eq!(s["format_version"], 1);
    assert!(s.get("favorite_opening").is_some());
    assert!(s.get("months").is_none());
}

#[test]
fn renderers_produce_output() {
    let report = analyze(&fixture(), "TestPlayer", 2025, "2025-12-31T00:00:00+00:00");
    let text = render_text(&report);
    assert!(text.contains("chess.com Wrapped 2025"));
    assert!(text.contains("TestPlayer played 5 games"));

    let md = render_markdown(&report);
    assert!(md.contains("| Metric | Value |"));
    assert!(md.contains("### Top opponents"));
    assert!(md.contains("### Monthly timeline"));

    let html = render_html(&report);
    assert!(html.contains("<title>chess.com Wrapped 2025 — TestPlayer</title>"));
    assert!(html.contains("Monthly timeline"));
}

#[test]
fn dates_match_known_timestamps() {
    // 2025-01-15T12:00:00Z
    let dt = ymd_hms(JAN_15);
    assert_eq!((dt.year, dt.month, dt.day), (2025, 1, 15));
    assert_eq!((dt.hour, dt.minute, dt.second), (12, 0, 0));
    assert_eq!(fmt_date(JAN_15), "2025-01-15");
    assert_eq!(month_key(JAN_15), "2025-01");
    assert!(in_year(JAN_15, 2025));
    assert!(!in_year(JAN_15, 2024));
    // 1970-01-01 was a Thursday → weekday() = 3
    assert_eq!(weekday(0), 3);
    assert_eq!(WEEKDAYS[weekday(JAN_15)], "Wednesday");
}

#[test]
fn slugify_strips_non_alnum() {
    assert_eq!(
        slugify("RedEyesDarknessMetalDrago"),
        "redeyesdarknessmetaldrago"
    );
    assert_eq!(slugify("User_Name-1"), "username1");
}
