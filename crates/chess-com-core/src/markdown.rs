//! Markdown recap — headline metrics table, top opponents, monthly timeline.
//! Ports the notebook's `md_num`/`md_table`/`jnum` summary cell.

use crate::payload::{OpponentEntry, WrappedReport};

pub(crate) fn md_num(n: i64) -> String {
    let s = n.to_string();
    let mut out = String::new();
    for (i, c) in s.chars().enumerate() {
        if i > 0 && (s.len() - i).is_multiple_of(3) {
            out.push(',');
        }
        out.push(c);
    }
    out
}

fn md_table(headers: &[&str], rows: &[Vec<String>]) -> String {
    let mut s = String::new();
    s.push_str("| ");
    s.push_str(&headers.join(" | "));
    s.push_str(" |\n|");
    for _ in headers {
        s.push_str(" --- |");
    }
    s.push('\n');
    for r in rows {
        s.push_str("| ");
        s.push_str(&r.join(" | "));
        s.push_str(" |\n");
    }
    s
}

fn jnum_str(v: Option<i64>) -> String {
    v.map(|n| n.to_string()).unwrap_or_else(|| "-".into())
}

fn opp_row(i: usize, e: &OpponentEntry) -> Vec<String> {
    vec![
        (i + 1).to_string(),
        e.username.clone(),
        md_num(e.games),
        md_num(e.wins),
        md_num(e.draws),
        md_num(e.losses),
        format!("{:.1}%", e.score * 100.0),
    ]
}

/// Markdown recap for a report.
pub fn render_markdown(report: &WrappedReport) -> String {
    let t = &report.totals;
    let r = &report.rating;
    let c = &report.calendar;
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

    let mut out = format!(
        "### chess.com Wrapped {} — {}\n\n",
        report.year, report.player
    );
    out.push_str(&md_table(
        &["Metric", "Value"],
        &[
            vec!["Games".into(), md_num(t.games)],
            vec![
                "W / D / L".into(),
                format!(
                    "{} / {} / {}",
                    md_num(t.wins),
                    md_num(t.draws),
                    md_num(t.losses)
                ),
            ],
            vec!["Score".into(), format!("{:.1}%", t.score * 100.0)],
            vec![
                "Rating (start → end)".into(),
                format!("{} → {}", jnum_str(r.start), jnum_str(r.end)),
            ],
            vec![
                "Rating range".into(),
                format!("{}–{}", jnum_str(r.min), jnum_str(r.max)),
            ],
            vec![
                "Longest win streak".into(),
                report.streaks.longest_win.to_string(),
            ],
            vec![
                "Longest loss streak".into(),
                report.streaks.longest_loss.to_string(),
            ],
            vec!["Unique opponents".into(), md_num(t.unique_opponents as i64)],
            vec!["Games as White".into(), md_num(t.white_games)],
            vec![
                "First → last game".into(),
                format!(
                    "{} → {}",
                    t.first_game.as_deref().unwrap_or("-"),
                    t.last_game.as_deref().unwrap_or("-")
                ),
            ],
            vec!["Favourite opening".into(), fav_opening.to_string()],
            vec!["Favourite speed".into(), fav_speed.to_string()],
            vec![
                "Busiest day".into(),
                format!(
                    "{} ({} games)",
                    c.busiest_day.as_deref().unwrap_or("-"),
                    md_num(c.busiest_day_games)
                ),
            ],
            vec!["Top weekday".into(), c.top_weekday.clone()],
            vec!["Top month".into(), c.top_month.clone()],
        ],
    ));

    if !report.opponents.top_opponents.is_empty() {
        out.push_str("\n### Top opponents\n\n");
        let rows: Vec<Vec<String>> = report
            .opponents
            .top_opponents
            .iter()
            .enumerate()
            .map(|(i, e)| opp_row(i, e))
            .collect();
        out.push_str(&md_table(
            &["#", "Opponent", "Games", "W", "D", "L", "Score"],
            &rows,
        ));
    }

    if !report.months.is_empty() {
        out.push_str("\n### Monthly timeline\n\n");
        let rows: Vec<Vec<String>> = report
            .months
            .iter()
            .map(|m| {
                vec![
                    m.month.clone(),
                    md_num(m.games),
                    md_num(m.wins),
                    md_num(m.draws),
                    md_num(m.losses),
                    format!("{:.1}%", m.score * 100.0),
                ]
            })
            .collect();
        out.push_str(&md_table(
            &["Month", "Games", "W", "D", "L", "Score"],
            &rows,
        ));
    }
    out
}
