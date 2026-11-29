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
}
