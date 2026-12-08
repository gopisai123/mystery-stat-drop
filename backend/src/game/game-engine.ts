import { players, playersById } from "../data/players.js";
import {
  answerSelectionDurationMs,
  clueDurationMs,
  clueOrder,
  pointsForDifficulty,
  roundDurationMs,
  type Difficulty,
  type Room,
  type RoundState,
  type TeamId,
  winningScore,
} from "../types/game.js";

function pick<T>(items: T[]) { return items[Math.floor(Math.random() * items.length)]; }
function team(value: TeamId): value is "A" | "B" { return value === "A" || value === "B"; }

export function currentRemaining(round: RoundState) {
  if (round.lastResumedAt === null) return round.remainingMs;
  return Math.max(0, round.remainingMs - (Date.now() - round.lastResumedAt));
}

export function updateClueIndex(round: RoundState) {
  const elapsed = roundDurationMs - currentRemaining(round);
  round.clueIndex = Math.min(clueOrder.length - 1, Math.floor(elapsed / clueDurationMs));
}

export function startRound(room: Room, broadcast: () => void, endRound: (reason: "time" | "lockout" | "correct") => void) {
  if (room.matchStatus === "completed" || room.matchStatus === "closed" || room.phase === "match_result") return;
  stopRound(room);
  if (room.resultTimer) clearTimeout(room.resultTimer);
  room.resultTimer = null;
  room.resultEndsAt = null;

  const candidates = players.filter((player) => !room.seenPlayerIds.has(player.id));
  if (candidates.length === 0) room.seenPlayerIds.clear();
  const available = players.filter((entry) => !room.seenPlayerIds.has(entry.id));
  if (available.length === 0) throw new Error("No players are available for a new round.");
  const player = pick(available);
  room.seenPlayerIds.add(player.id);
  room.roundNumber += 1;
  const round: RoundState = {
    player,
    clues: clueOrder.map((difficulty) => ({ difficulty, text: pick(player.clues[difficulty]).text })),
    clueIndex: 0,
    remainingMs: roundDurationMs,
    lastResumedAt: Date.now(),
    ticker: null,
    answerTimer: null,
    answerDeadline: null,
    buzzingTeam: null,
    selectedAnswerId: null,
    lockedTeams: new Set(),
    submitting: false,
    result: null,
  };
  room.round = round;
  room.phase = "round";
  room.matchStatus = "playing";
  room.matchWinner = null;
  round.ticker = setInterval(() => {
    if (room.round !== round || room.phase !== "round" || room.matchStatus !== "playing") return;
    updateClueIndex(round);
    if (currentRemaining(round) <= 0) endRound("time");
    else broadcast();
  }, 100);
  broadcast();
}

export function pauseRound(round: RoundState) {
  round.remainingMs = currentRemaining(round);
  round.lastResumedAt = null;
}

export function resumeRound(round: RoundState) {
  if (round.remainingMs > 0) round.lastResumedAt = Date.now();
}

export function stopRound(room: Room) {
  if (!room.round) return;
  if (room.round.ticker) clearInterval(room.round.ticker);
  if (room.round.answerTimer) clearTimeout(room.round.answerTimer);
  room.round.ticker = null;
  room.round.answerTimer = null;
  room.round.answerDeadline = null;
}

export function beginMatch(room: Room, broadcast: () => void, endRound: (reason: "time" | "lockout" | "correct") => void) {
  stopRound(room);
  if (room.resultTimer) clearTimeout(room.resultTimer);
  room.resultTimer = null;
  room.resultEndsAt = null;
  room.scores = { A: 0, B: 0 };
  room.statistics = { A: { correctAnswers: 0, wrongAnswers: 0 }, B: { correctAnswers: 0, wrongAnswers: 0 } };
  room.roundNumber = 0;
  room.seenPlayerIds.clear();
  room.matchWinner = null;
  room.phase = "lobby";
  room.matchStatus = "waiting";
  startRound(room, broadcast, endRound);
}

function clearAnswerTimer(round: RoundState) {
  if (round.answerTimer) clearTimeout(round.answerTimer);
  round.answerTimer = null;
  round.answerDeadline = null;
}

export function expireAnswerSelection(
  room: Room,
  activeRound: RoundState,
  broadcast: () => void,
  endRound: (reason: "time" | "lockout" | "correct") => void,
) {
  if (room.round !== activeRound || room.phase !== "round" || room.matchStatus !== "playing" || !activeRound.buzzingTeam) return;
  const failedTeam = activeRound.buzzingTeam;
  clearAnswerTimer(activeRound);
  activeRound.lockedTeams.add(failedTeam);
  room.statistics[failedTeam].wrongAnswers += 1;
  activeRound.buzzingTeam = null;
  activeRound.selectedAnswerId = null;
  if (activeRound.lockedTeams.size === 2) endRound("lockout");
  else {
    resumeRound(activeRound);
    broadcast();
  }
}

export function buzz(room: Room, playerId: string, broadcast: () => void, endRound: (reason: "time" | "lockout" | "correct") => void) {
  const player = room.players.get(playerId);
  const round = room.round;
  if (!player || !round || room.phase !== "round" || room.matchStatus !== "playing" || !team(player.team) || round.buzzingTeam || round.lockedTeams.has(player.team)) return "This buzz is not valid.";
  updateClueIndex(round);
  if (currentRemaining(round) <= 0) { endRound("time"); return "The round has ended."; }
  pauseRound(round);
  round.buzzingTeam = player.team;
  round.selectedAnswerId = null;
  round.answerDeadline = Date.now() + answerSelectionDurationMs;
  const activeRound = round;
  round.answerTimer = setTimeout(() => {
    expireAnswerSelection(room, activeRound, broadcast, endRound);
  }, answerSelectionDurationMs);
  broadcast();
  return null;
}

export function chooseAnswer(room: Room, playerId: string, answerId: string, endRound: (reason: "time" | "lockout" | "correct") => void) {
  const player = room.players.get(playerId);
  const round = room.round;
  if (!player || !round || room.phase !== "round" || room.matchStatus !== "playing" || !team(player.team) || round.buzzingTeam !== player.team || !round.answerDeadline || Date.now() >= round.answerDeadline || !playersById.has(answerId)) return "You cannot select an answer right now.";
  if (currentRemaining(round) <= 0) { endRound("time"); return "The round has ended."; }
  round.selectedAnswerId = answerId;
  return null;
}

export function submitAnswer(room: Room, playerId: string, endRound: (reason: "time" | "lockout" | "correct") => void) {
  const player = room.players.get(playerId);
  const round = room.round;
  if (!player || !round || room.phase !== "round" || room.matchStatus !== "playing" || !team(player.team) || round.buzzingTeam !== player.team || !round.selectedAnswerId || !round.answerDeadline || Date.now() >= round.answerDeadline || round.submitting) return { error: "This answer cannot be submitted." } as const;
  if (currentRemaining(round) <= 0) { endRound("time"); return { error: "The round has ended." } as const; }
  round.submitting = true;
  const answer = playersById.get(round.selectedAnswerId);
  if (!answer) {
    round.submitting = false;
    return { error: "Unknown answer." } as const;
  }
  clearAnswerTimer(round);
  if (answer.id === round.player.id) {
    updateClueIndex(round);
    const difficulty: Difficulty = round.clues[round.clueIndex].difficulty;
    const points = pointsForDifficulty[difficulty];
    room.scores[player.team] += points;
    room.statistics[player.team].correctAnswers += 1;
    const won = room.scores[player.team] >= winningScore;
    round.result = {
      correctPlayer: { id: round.player.id, name: round.player.name, country: round.player.country, role: round.player.role },
      correctTeam: player.team,
      points,
      reason: "correct",
    };
    round.buzzingTeam = null;
    round.selectedAnswerId = null;
    round.submitting = false;
    if (won) room.matchWinner = player.team;
    endRound("correct");
    return { correct: true, team: player.team, points, won } as const;
  }
  room.statistics[player.team].wrongAnswers += 1;
  round.lockedTeams.add(player.team);
  round.buzzingTeam = null;
  round.selectedAnswerId = null;
  round.submitting = false;
  if (round.lockedTeams.size === 2) return { correct: false, end: true } as const;
  if (currentRemaining(round) <= 0) {
    endRound("time");
    return { correct: false, end: true } as const;
  }
  resumeRound(round);
  return { correct: false, end: false } as const;
}

export function safeState(room: Room, viewerId: string) {
  const viewer = room.players.get(viewerId);
  const round = room.round;
  const canSeeSelection = Boolean(viewer?.team && round?.buzzingTeam === viewer.team);
  const selectedAnswer = canSeeSelection && round?.selectedAnswerId ? playersById.get(round.selectedAnswerId) : undefined;
  return {
    code: room.code,
    creatorId: room.creatorId,
    phase: room.phase,
    matchStatus: room.matchStatus,
    matchWinner: room.matchWinner,
    roundNumber: room.roundNumber,
    scores: room.scores,
    statistics: room.statistics,
    players: [...room.players.values()].map(({ id, name, team: assignedTeam, connected }) => ({ id, name, team: assignedTeam, connected })),
    resultRemainingMs: room.resultEndsAt ? Math.max(0, room.resultEndsAt - Date.now()) : 0,
    round: round ? {
      clue: room.phase === "round" ? round.clues[round.clueIndex] : undefined,
      clueIndex: round.clueIndex,
      remainingMs: currentRemaining(round),
      answerRemainingMs: round.answerDeadline ? Math.max(0, round.answerDeadline - Date.now()) : 0,
      buzzingTeam: round.buzzingTeam,
      lockedTeams: [...round.lockedTeams],
      selectedAnswerId: canSeeSelection ? round.selectedAnswerId : null,
      selectedAnswer: selectedAnswer ? { id: selectedAnswer.id, name: selectedAnswer.name } : null,
      result: room.phase === "round_result" || room.phase === "match_result" ? round.result : undefined,
    } : null,
  };
}
