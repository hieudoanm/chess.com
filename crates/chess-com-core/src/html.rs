//! Self-contained HTML Wrapped page (inline CSS, no assets).

use crate::markdown::md_num;
use crate::payload::{OpponentEntry, WrappedReport};

fn esc(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

fn opt_num(v: Option<i64>) -> String {
    v.map(|n| n.to_string()).unwrap_or_else(|| "-".into())
}

fn stat(label: &str, value: &str) -> String {
    format!(
        "<div class=\"stat\"><div class=\"stat-label\">{}</div><div class=\"stat-value\">{}</div></div>",
        esc(label),
        esc(value),
    )
}

fn opp_card(title: &str, e: Option<&OpponentEntry>) -> String {
    match e {
        Some(e) => format!(
            "<div class=\"opp\"><h3>{}</h3><p class=\"opp-name\">{}</p>\
             <p class=\"opp-record\">{}–{}–{} · {:.1}%</p></div>",
            esc(title),
            esc(&e.username),
            e.wins,
            e.draws,
            e.losses,
            e.score * 100.0,
        ),
        None => String::new(),
    }
}

/// Render a self-contained dark HTML Wrapped page.
pub fn render_html(report: &WrappedReport) -> String {
    let t = &report.totals;
    let r = &report.rating;
    let c = &report.calendar;

    let mut stats = String::new();
    stats.push_str(&stat("Games", &md_num(t.games)));
    stats.push_str(&stat(
        "W / D / L",
        &format!("{} / {} / {}", t.wins, t.draws, t.losses),
    ));
    stats.push_str(&stat("Score", &format!("{:.1}%", t.score * 100.0)));
    stats.push_str(&stat(
        "Rating",
        &format!("{} → {}", opt_num(r.start), opt_num(r.end)),
    ));
    stats.push_str(&stat(
        "Longest win streak",
        &report.streaks.longest_win.to_string(),
    ));
    stats.push_str(&stat(
        "Longest loss streak",
        &report.streaks.longest_loss.to_string(),
    ));

    let mut opps = String::new();
    opps.push_str(&opp_card(
        "Most played",
        report.opponents.top_opponent.as_ref(),
    ));
    opps.push_str(&opp_card("Nemesis", report.opponents.nemesis.as_ref()));
    opps.push_str(&opp_card("Rival", report.opponents.rival.as_ref()));
    opps.push_str(&opp_card(
        "Best record",
        report.opponents.best_opponent.as_ref(),
    ));

    let months_rows: String = report
        .months
        .iter()
        .map(|m| {
            format!(
                "<tr><td>{}</td><td>{}</td><td>{}</td><td>{}</td><td>{}</td><td>{:.1}%</td></tr>",
                esc(&m.month),
                m.games,
                m.wins,
                m.draws,
                m.losses,
                m.score * 100.0,
            )
        })
        .collect();

    let fav_opening = report
        .openings
        .favorite
        .as_ref()
        .map(|e| e.name.as_str())
        .unwrap_or("-");
    let fav_speed = report
        .speeds
        .favorite
        .as_ref()
        .map(|e| e.name.as_str())
        .unwrap_or("-");

    format!(
        "<!doctype html>\n<html lang=\"en\"><head><meta charset=\"utf-8\">\
         <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\
         <title>chess.com Wrapped {} — {}</title>\
         <style>\
         body{{margin:0;background:#0f1115;color:#e8eaf0;font-family:system-ui,sans-serif}}\
         main{{max-width:56rem;margin:0 auto;padding:3rem 1.5rem}}\
         h1{{font-size:2.5rem;margin:0 0 .25rem}}\
         .sub{{color:#9aa3b2;margin-bottom:2.5rem}}\
         .stats{{display:grid;grid-template-columns:repeat(auto-fit,minmax(10rem,1fr));gap:1rem;margin-bottom:2.5rem}}\
         .stat{{background:#171a21;border:1px solid #262b36;border-radius:.75rem;padding:1rem}}\
         .stat-label{{font-size:.75rem;text-transform:uppercase;letter-spacing:.08em;color:#9aa3b2}}\
         .stat-value{{font-size:1.5rem;font-weight:700;margin-top:.25rem}}\
         .opps{{display:grid;grid-template-columns:repeat(auto-fit,minmax(12rem,1fr));gap:1rem;margin-bottom:2.5rem}}\
         .opp{{background:#171a21;border:1px solid #262b36;border-radius:.75rem;padding:1rem}}\
         .opp h3{{margin:0;font-size:.75rem;text-transform:uppercase;letter-spacing:.08em;color:#9aa3b2}}\
         .opp-name{{font-size:1.25rem;font-weight:700;margin:.5rem 0 .25rem}}\
         .opp-record{{color:#9aa3b2;margin:0}}\
         table{{width:100%;border-collapse:collapse;font-size:.9rem}}\
         th,td{{text-align:left;padding:.5rem .75rem;border-bottom:1px solid #262b36}}\
         th{{color:#9aa3b2;font-size:.75rem;text-transform:uppercase;letter-spacing:.08em}}\
         .notes{{color:#9aa3b2;font-size:.85rem;margin-top:2.5rem}}\
         </style></head><body><main>\
         <h1>chess.com Wrapped {}</h1>\
         <p class=\"sub\">{} · {} games · favorite opening {} · favorite speed {} · busiest day {} ({} games) · top weekday {} · top month {}</p>\
         <div class=\"stats\">{}</div>\
         <div class=\"opps\">{}</div>\
         <h2>Monthly timeline</h2>\
         <table><thead><tr><th>Month</th><th>Games</th><th>W</th><th>D</th><th>L</th><th>Score</th></tr></thead>\
         <tbody>{}</tbody></table>\
         <p class=\"notes\">Generated {} · rebuilt from the public chess.com archives · rated and casual games only.</p>\
         </main></body></html>",
        report.year,
        esc(&report.player),
        report.year,
        esc(&report.player),
        t.games,
        esc(fav_opening),
        esc(fav_speed),
        esc(c.busiest_day.as_deref().unwrap_or("-")),
        c.busiest_day_games,
        esc(&c.top_weekday),
        esc(&c.top_month),
        stats,
        opps,
        months_rows,
        esc(&report.generated_at),
    )
}
