export interface WdlStats {
  games: number;
  wins: number;
  draws: number;
  losses: number;
  score: number;
}

export interface OpponentStat extends WdlStats {
  opponent: string;
  title: string;
  first_date: string;
  last_date: string;
  avatar?: string;
  name?: string;
}

export interface PlayerInfo {
  name?: string;
  username?: string;
  avatar?: string;
  url?: string;
}

export interface GeneratedData {
  username: string;
  player: PlayerInfo;
  generated_at: string;
}

export interface RivalriesData extends GeneratedData {
  opponents: number;
  min_games: number;
  most_played?: OpponentStat;
  dead_heat?: OpponentStat;
  beat_me_most?: OpponentStat;
  most: OpponentStat[];
  best: OpponentStat[];
  worst: OpponentStat[];
}

export interface GameEntry {
  opponent: string;
  title: string;
  date: string;
  result: string;
  outcome: string;
  eco: string;
  time_control: string;
  speed: string;
}

export interface TitleStats extends WdlStats {
  title: string;
  players: number;
}

export interface EcoStats extends WdlStats {
  eco: string;
}

export interface VersusMastersData extends GeneratedData {
  totals: WdlStats;
  by_speed: Record<string, WdlStats>;
  by_title: TitleStats[];
  by_eco: EcoStats[];
  opponents: OpponentStat[];
  games: GameEntry[];
}

export interface OpeningStats extends WdlStats {
  name: string;
}

export interface AccuracyStats {
  games: number;
  mean: number | null;
  by_outcome: Record<string, number | null>;
  sloppy: number;
  worst: InsightGame[];
}

export interface RatingPoint {
  month: string;
  rating: number;
}

export interface FormRow extends WdlStats {
  month: string;
}

export interface Streaks {
  unbeaten: number;
  wins_between_defeats: number;
  worst_skid: number;
}

export interface InsightGame {
  date: string;
  opponent: string;
  color: string;
  outcome: string;
  result: string;
  opening: string;
  time_class: string;
  time_control: string;
  rated: boolean;
  my_rating: number | null;
  opp_rating: number | null;
  accuracy: number | null;
  opp_accuracy: number | null;
}

export interface NamedWdlStats extends WdlStats {
  name: string;
  code?: string;
}

export interface CountryStats extends WdlStats {
  country: string;
  code: string;
}

export interface WildSolidStats {
  wild: WdlStats;
  solid: WdlStats;
}

export interface InsightsProfileDimensions {
  time_control: NamedWdlStats | null;
  colour: NamedWdlStats | null;
  opening: NamedWdlStats | null;
  time_of_day_utc: NamedWdlStats | null;
  style: NamedWdlStats | null;
  country: NamedWdlStats | null;
}

export interface InsightsWhimsical {
  best_time_of_day: NamedWdlStats | null;
  worst_time_of_day: NamedWdlStats | null;
  most_active_time_of_day: NamedWdlStats | null;
  wild_vs_solid: WildSolidStats;
  wildness_median: number;
  best_country: NamedWdlStats | null;
  worst_country: NamedWdlStats | null;
  most_played_opening: OpeningStats | null;
  streaks: Streaks;
}

export interface InsightsProfile {
  strengths: InsightsProfileDimensions;
  weaknesses: InsightsProfileDimensions;
  whimsical: InsightsWhimsical;
}

export interface InsightsData extends GeneratedData {
  ratings: Record<string, number>;
  totals: WdlStats;
  by_class: Record<string, WdlStats>;
  by_color: Record<string, WdlStats>;
  by_opening: OpeningStats[];
  accuracy: AccuracyStats;
  rating_monthly: Record<string, RatingPoint[]>;
  form: FormRow[];
  streaks: Streaks;
  recent: InsightGame[];
  by_time_of_day: Record<string, WdlStats>;
  by_style: WildSolidStats;
  by_country: CountryStats[];
  country_coverage: { opponents: number; games: number };
  insights_profile: InsightsProfile;
}

export interface StalkerOpening extends WdlStats {
  name: string;
  share: number;
}

export interface NemesisStat extends WdlStats {
  opponent: string;
  first_date: string;
  last_date: string;
  avg_opp_rating?: number | null;
}

export interface PredictabilityStats {
  score: number;
  top1_share: number;
  top3_share: number;
  top5_share: number;
  distinct_openings: number;
  most_played: string;
  most_played_share: number;
}

export interface PsychologySample {
  games: number;
  score: number | null;
  wins?: number;
  draws?: number;
  losses?: number;
}

export interface RatingDrop {
  date: string;
  opponent: string;
  speed: string;
  delta: number;
  rating: number | null;
}

export interface PsychologyStats {
  after_loss: PsychologySample;
  after_2plus_losses: PsychologySample;
  best_win_streak: number;
  worst_loss_streak: number;
  mean_rating_delta: Record<string, number>;
  biggest_drops: RatingDrop[];
}

export interface RatingBandStats extends WdlStats {
  band: string;
}

export interface UpsetRecord extends WdlStats {
  avg_rating_gap: number | null;
}

export interface StalkerAccuracy {
  games: number;
  mean: number | null;
  by_outcome: Record<string, number | null>;
  sloppy: number;
}

export interface StalkersData extends GeneratedData {
  ratings: Record<string, number>;
  totals: WdlStats;
  games_count: number;
  predictability: PredictabilityStats;
  repertoire: StalkerOpening[];
  best_openings: StalkerOpening[];
  worst_openings: StalkerOpening[];
  nemesis: NemesisStat[];
  most_played?: NemesisStat;
  by_class: Record<string, WdlStats>;
  loss_methods: Record<string, number>;
  psychology: PsychologyStats;
  by_rating_band: RatingBandStats[];
  upset_record: UpsetRecord;
  accuracy: StalkerAccuracy;
}

export interface WrappedOpponent extends WdlStats {
  username: string;
}

export interface WrappedNamedStat {
  name: string;
  games: number;
}

export interface WrappedMonth extends WdlStats {
  month: string;
}

export interface WrappedYear {
  year: number;
  generated_at: string;
  totals: WdlStats & {
    rated_games: number;
    unique_opponents: number;
    white_games: number;
    first_game: string | null;
    last_game: string | null;
  };
  rating: {
    min: number | null;
    max: number | null;
    start: number | null;
    end: number | null;
  };
  streaks: { longest_win: number; longest_loss: number };
  opponents: {
    top_opponent: WrappedOpponent | null;
    nemesis: WrappedOpponent | null;
    rival: WrappedOpponent | null;
    best_opponent: WrappedOpponent | null;
    top_opponents: WrappedOpponent[];
  };
  openings: {
    favorite: WrappedNamedStat | null;
    top: WrappedNamedStat[];
  };
  speeds: {
    favorite: WrappedNamedStat | null;
    mix: Record<string, number>;
  };
  calendar: {
    busiest_day: string | null;
    busiest_day_games: number;
    top_weekday: string | null;
    top_month: string | null;
  };
  months: WrappedMonth[];
}

export interface WrappedData extends GeneratedData {
  years: WrappedYear[];
}
