//! Human-readable renderings of a [`WrappedReport`]: terminal recap
//! (the notebook's final `println!` block), Markdown tables, and a
//! self-contained HTML page.

pub use crate::html::render_html;
pub use crate::markdown::render_markdown;

use crate::payload::WrappedReport;

/// Terminal recap — mirrors the notebook's `================ chess.com
/// Wrapped {year} ================` block.
pub fn render_text(report: &WrappedReport) -> String {
    let t = &report.totals;
    let rating = &report.rating;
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
    let busiest = report.calendar.busiest_day.as_deref().unwrap_or("-");
    format!(
        "================ chess.com Wrapped {} ================\n\
         {} played {} games\n  {} wins / {} draws / {} losses\n  \
         score {:.1}%  |  rating {} -> {}\n  \
         longest win streak {}, longest loss streak {}\n  \
         favorite opening: {}\n  favorite speed:   {}\n  busiest day:      {}\n\
         ============================================================",
        report.year,
        report.player,
        t.games,
        t.wins,
        t.draws,
        t.losses,
        t.score * 100.0,
        opt_num(rating.start),
        opt_num(rating.end),
        report.streaks.longest_win,
        report.streaks.longest_loss,
        fav_opening,
        fav_speed,
        busiest,
    )
}

fn opt_num(v: Option<i64>) -> String {
    v.map(|n| n.to_string()).unwrap_or_else(|| "-".into())
}
