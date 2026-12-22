export type TeamId = "A" | "B" | null;
export type Difficulty = "hard" | "medium" | "easy" | "giveaway";
export type GamePhase = "lobby" | "round" | "round_result" | "match_result";
export type MatchStatus = "waiting" | "playing" | "round-result" | "completed" | "closed";

export interface Clue { text: string; source: string }
export interface PlayerRecord {
  id: string;
  name: string;
  country: string;
  role: string;
  careerStatus?: string;
  clues: Record<Difficulty, Clue[]>;
}

export interface RoomPlayer {
  id: string;
  socketId: string | null;
  name: string;
  team: TeamId;
  connected: boolean;
}

export interface RoundState {
  player: PlayerRecord;
  clues: { difficulty: Difficulty; text: string }[];
  clueIndex: number;
  remainingMs: number;
  lastResumedAt: number | null;
  ticker: ReturnType<typeof setInterval> | null;
  answerTimer: ReturnType<typeof setTimeout> | null;
  answerDeadline: number | null;
  buzzingTeam: Exclude<TeamId, null> | null;
  selectedAnswerId: string | null;
  lockedTeams: Set<Exclude<TeamId, null>>;
  submitting: boolean;
  result: null | {
    correctPlayer: Pick<PlayerRecord, "id" | "name" | "country" | "role">;
    correctTeam: Exclude<TeamId, null> | null;
    points: number;
    reason: "correct" | "time" | "lockout";
  };
}

export interface TeamStatistics {
  correctAnswers: number;
  wrongAnswers: number;
}

export interface Room {
  code: string;
  creatorId: string;
  players: Map<string, RoomPlayer>;
  scores: Record<Exclude<TeamId, null>, number>;
  statistics: Record<Exclude<TeamId, null>, TeamStatistics>;
  phase: GamePhase;
  matchStatus: MatchStatus;
  matchWinner: Exclude<TeamId, null> | null;
  roundNumber: number;
  seenPlayerIds: Set<string>;
  round: RoundState | null;
  resultTimer: ReturnType<typeof setTimeout> | null;
  resultEndsAt: number | null;
}

export const clueOrder: Difficulty[] = ["hard", "medium", "easy", "giveaway"];
export const pointsForDifficulty: Record<Difficulty, number> = { hard: 40, medium: 30, easy: 20, giveaway: 10 };
export const roundDurationMs = 60_000;
export const clueDurationMs = 15_000;
export const answerSelectionDurationMs = 15_000;
export const resultDisplayDurationMs = 5_000;
export const winningScore = 150;
