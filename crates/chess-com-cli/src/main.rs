//! chess-com CLI — Wrapped-style analysis of a Chess.com player's public
//! archives. Mirrors the `spotify-wrapped` command surface: `analyze`,
//! `json`, `report`, `export`, `doctor`.

mod fetch;

use std::fs;
use std::path::PathBuf;

use anyhow::{Context, Result};
use chess_com_core::{WrappedReport, analyze, render_html, render_text, slugify};
use clap::{Parser, Subcommand};
use fetch::{FetchedYear, check_user, fetch_year, iso_now};

#[derive(Parser)]
#[command(name = "chess-com", version, about = "chess.com Wrapped analysis")]
struct Cli {
    #[command(subcommand)]
    command: Command,
}

#[derive(Subcommand)]
enum Command {
    /// Fetch a player's archives and print a terminal Wrapped recap.
    Analyze {
        /// Chess.com username.
        user: String,
        /// Calendar year to analyse (default: current year).
        #[arg(long)]
        year: Option<i64>,
        /// Emit the full report payload as JSON instead of text.
        #[arg(long)]
        json: bool,
    },
    /// Emit the full Wrapped report payload as JSON.
    Json {
        /// Chess.com username.
        user: String,
        /// Calendar year to analyse (default: current year).
        #[arg(long)]
        year: Option<i64>,
    },
    /// Render a self-contained HTML Wrapped report.
    Report {
        /// Chess.com username.
        user: String,
        /// Calendar year to analyse (default: current year).
        #[arg(long)]
        year: Option<i64>,
        /// Output HTML file.
        #[arg(short, long)]
        output: PathBuf,
    },
    /// Write the `{user}_wrapped_{year}.json` + `_summary.json` payloads.
    Export {
        /// Chess.com username.
        user: String,
        /// Calendar year to analyse (default: current year).
        #[arg(long)]
        year: Option<i64>,
        /// Output directory.
        #[arg(short, long, default_value = ".")]
        out: PathBuf,
    },
    /// Check API reachability: profile resolution and archive counts.
    Doctor {
        /// Chess.com username.
        user: String,
        /// Also fetch this year's archives and count games.
        #[arg(long)]
        year: Option<i64>,
        /// Emit diagnostics as JSON.
        #[arg(long)]
        json: bool,
    },
}

fn resolve_year(year: Option<i64>) -> i64 {
    year.unwrap_or_else(fetch::current_year)
}

fn build_report(fetched: &FetchedYear, user: &str, year: i64) -> WrappedReport {
    let mut report = analyze(&fetched.plays, &fetched.canonical, year, &iso_now());
    report.user = user.to_string();
    report
}

fn run_analyze(user: &str, year: i64, json: bool) -> Result<()> {
    let fetched = fetch_year(user, year)?;
    let report = build_report(&fetched, user, year);
    if json {
        println!("{}", serde_json::to_string_pretty(&report)?);
    } else {
        println!("{}", render_text(&report));
    }
    Ok(())
}

fn run_json(user: &str, year: i64) -> Result<()> {
    run_analyze(user, year, true)
}

fn run_report(user: &str, year: i64, output: &PathBuf) -> Result<()> {
    let fetched = fetch_year(user, year)?;
    let report = build_report(&fetched, user, year);
    fs::write(output, render_html(&report))
        .with_context(|| format!("write {}", output.display()))?;
    eprintln!("wrote {}", output.display());
    Ok(())
}

fn run_export(user: &str, year: i64, out: &PathBuf) -> Result<()> {
    let fetched = fetch_year(user, year)?;
    let report = build_report(&fetched, user, year);
    let slug = slugify(&fetched.canonical);
    fs::create_dir_all(out)?;

    let full = out.join(format!("{slug}_wrapped_{year}.json"));
    fs::write(&full, serde_json::to_string_pretty(&report)? + "\n")?;

    let summary = out.join(format!("{slug}_wrapped_{year}_summary.json"));
    fs::write(
        &summary,
        serde_json::to_string_pretty(&report.summary())? + "\n",
    )?;

    println!("wrote {} and {}", full.display(), summary.display());
    Ok(())
}

fn run_doctor(user: &str, year: Option<i64>, json: bool) -> Result<()> {
    let (canonical, name) = check_user(user)?;
    match year {
        Some(y) => {
            let fetched = fetch_year(&canonical, y)?;
            if json {
                println!(
                    "{}",
                    serde_json::to_string_pretty(&serde_json::json!({
                        "player": canonical,
                        "name": name,
                        "year": y,
                        "games": fetched.plays.len(),
                        "archives_in_year": fetched.archives_in_year,
                        "total_archives": fetched.total_archives,
                    }))?
                );
            } else {
                println!(
                    "Player: {} ({})\nArchives in {}: {} of {}\nGames in {}: {}",
                    canonical,
                    name,
                    y,
                    fetched.archives_in_year,
                    fetched.total_archives,
                    y,
                    fetched.plays.len(),
                );
            }
        }
        None => {
            if json {
                println!(
                    "{}",
                    serde_json::to_string_pretty(&serde_json::json!({
                        "player": canonical,
                        "name": name,
                    }))?
                );
            } else {
                println!("Player: {} ({})", canonical, name);
            }
        }
    }
    Ok(())
}

fn main() -> Result<()> {
    let cli = Cli::parse();
    match cli.command {
        Command::Analyze { user, year, json } => run_analyze(&user, resolve_year(year), json),
        Command::Json { user, year } => run_json(&user, resolve_year(year)),
        Command::Report { user, year, output } => run_report(&user, resolve_year(year), &output),
        Command::Export { user, year, out } => run_export(&user, resolve_year(year), &out),
        Command::Doctor { user, year, json } => run_doctor(&user, year, json),
    }
}
