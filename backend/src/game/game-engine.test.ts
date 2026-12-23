import assert from "node:assert/strict";
import test from "node:test";
import { players, playersById, searchPlayers } from "../data/players.js";
import {
  answerSelectionDurationMs,
  clueDurationMs,
  roundDurationMs,
  winningScore,
  type Room,
} from "../types/game.js";
import {
  buzz,
  beginMatch,
  chooseAnswer,
  currentRemaining,
  expireAnswerSelection,
  safeState,
  startRound,
  stopRound,
  submitAnswer,
  updateClueIndex,
} from "./game-engine.js";

function makeRoom(): Room {
  return {
    code: "TEST",
    creatorId: "p1",
    phase: "lobby",
    matchStatus: "waiting",
    matchWinner: null,
    roundNumber: 0,
    players: new Map([
      ["p1", { id: "p1", socketId: "s1", name: "One", team: "A", connected: true }],
      ["p2", { id: "p2", socketId: "s2", name: "Two", team: "B", connected: true }],
    ]),
    scores: { A: 0, B: 0 },
    statistics: { A: { correctAnswers: 0, wrongAnswers: 0 }, B: { correctAnswers: 0, wrongAnswers: 0 } },
    seenPlayerIds: new Set(),
    round: null,
    resultTimer: null,
    resultEndsAt: null,
  };
}

function start(room: Room) {
  startRound(room, () => undefined, () => undefined);
  return room.round!;
}

function correctAnswer(room: Room, playerId: string, elapsedMs = 0) {
  const round = room.round!;
  round.lastResumedAt = Date.now() - elapsedMs;
  assert.equal(buzz(room, playerId, () => undefined, () => undefined), null);
  assert.equal(chooseAnswer(room, playerId, round.player.id, () => undefined), null);
  return submitAnswer(room, playerId, () => undefined);
}

test("dataset is large, unique and complete", () => {
  assert.ok(players.length >= 50);
  assert.equal(new Set(players.map((player) => player.id)).size, players.length);
  assert.equal(new Set(players.map((player) => player.name.toLocaleLowerCase())).size, players.length);

  const clueTexts = new Set<string>();
  let totalClues = 0;
  for (const player of players) {
    for (const difficulty of ["hard", "medium", "easy", "giveaway"] as const) {
      const clues = player.clues[difficulty];
      assert.ok(clues.length >= 1, `${player.name} has no ${difficulty} clues`);
      for (const clue of clues) {
        assert.ok(!clueTexts.has(clue.text), `duplicate clue within ${player.name}: ${clue.text}`);
        clueTexts.add(clue.text);
        totalClues += 1;
      }
    }
    clueTexts.clear();
  }
  assert.ok(totalClues >= 400);
});

test("player search ranks canonical name prefixes first", () => {
  const results = searchPlayers("sach");
  assert.ok(results.length > 0);
  assert.ok(results[0].name.toLocaleLowerCase().startsWith("sach"));
});

test("round lasts 60 seconds with clues progressing every 15 seconds", () => {
  const room = makeRoom();
  const round = start(room);
  assert.equal(roundDurationMs, 60_000);
  assert.equal(round.remainingMs, roundDurationMs);
  assert.ok(currentRemaining(round) <= roundDurationMs);
  for (let clueIndex = 0; clueIndex < 4; clueIndex += 1) {
    round.lastResumedAt = Date.now() - clueIndex * clueDurationMs;
    updateClueIndex(round);
    assert.equal(round.clueIndex, clueIndex);
  }
  round.lastResumedAt = Date.now() - (clueDurationMs + 50);
  updateClueIndex(round);
  assert.equal(round.clueIndex, 1);
  stopRound(room);
});

test("valid buzz pauses countdown and another team cannot win a second buzz", () => {
  const room = makeRoom();
  const round = start(room);
  round.lastResumedAt = Date.now() - 12_000;
  const beforeBuzz = currentRemaining(round);
  assert.equal(buzz(room, "p1", () => undefined, () => undefined), null);
  assert.ok(Math.abs(currentRemaining(round) - beforeBuzz) < 50);
  assert.equal(round.answerDeadline! - Date.now() <= answerSelectionDurationMs, true);
  assert.equal(buzz(room, "p2", () => undefined, () => undefined), "This buzz is not valid.");
  stopRound(room);
});

test("selected answer is shared with the answering team only and the first submission wins", () => {
  const room = makeRoom();
  room.players.set("p3", { id: "p3", socketId: "s3", name: "Three", team: "A", connected: true });
  const round = start(room);
  const wrong = [...playersById.values()].find((player) => player.id !== round.player.id)!;
  assert.equal(buzz(room, "p1", () => undefined, () => undefined), null);
  assert.equal(chooseAnswer(room, "p1", wrong.id, () => undefined), null);
  assert.equal(safeState(room, "p1").round?.selectedAnswer?.id, wrong.id);
  assert.equal(safeState(room, "p3").round?.selectedAnswer?.name, wrong.name);
  assert.equal(safeState(room, "p2").round?.selectedAnswer, null);
  const first = submitAnswer(room, "p1", () => undefined);
  const second = submitAnswer(room, "p3", () => undefined);
  assert.equal(first.correct, false);
  assert.ok("error" in second);
  stopRound(room);
});

test("wrong answer locks its team and resumes the same remaining countdown", () => {
  const room = makeRoom();
  const round = start(room);
  round.lastResumedAt = Date.now() - 58_000;
  const wrong = [...playersById.values()].find((player) => player.id !== round.player.id)!;
  assert.equal(buzz(room, "p1", () => undefined, () => undefined), null);
  assert.equal(chooseAnswer(room, "p1", wrong.id, () => undefined), null);
  const result = submitAnswer(room, "p1", () => undefined);
  assert.equal(result.correct, false);
  assert.equal(result.end, false);
  assert.ok(round.lockedTeams.has("A"));
  assert.equal(room.statistics.A.wrongAnswers, 1);
  assert.ok(currentRemaining(round) <= 2_000);
  assert.equal(buzz(room, "p1", () => undefined, () => undefined), "This buzz is not valid.");
  assert.equal(buzz(room, "p2", () => undefined, () => undefined), null);
  stopRound(room);
});

test("answer selection timeout locks out team and allows other team to continue", () => {
  const room = makeRoom();
  const round = start(room);
  round.lastResumedAt = Date.now() - 50_000;
  assert.equal(buzz(room, "p1", () => undefined, () => undefined), null);
  assert.equal(round.answerDeadline! - Date.now() <= answerSelectionDurationMs, true);
  let broadcasts = 0;
  expireAnswerSelection(room, round, () => { broadcasts += 1; }, () => assert.fail("one unlocked team should continue"));
  assert.ok(round.lockedTeams.has("A"));
  assert.equal(round.buzzingTeam, null);
  assert.equal(room.statistics.A.wrongAnswers, 1);
  assert.equal(broadcasts, 1);
  assert.ok(currentRemaining(round) <= 10_000);
  assert.equal(buzz(room, "p2", () => undefined, () => undefined), null);
  stopRound(room);
});

test("correct answer awards the current clue points and ordinary scores accumulate", () => {
  const cases = [
    { elapsed: 0, points: 40 },
    { elapsed: 16_000, points: 30 },
    { elapsed: 31_000, points: 20 },
    { elapsed: 46_000, points: 10 },
  ];
  for (const { elapsed, points } of cases) {
    const room = makeRoom();
    start(room);
    const result = correctAnswer(room, "p1", elapsed);
    assert.equal(result.correct, true);
    assert.equal(result.points, points);
    assert.equal(room.scores.A, points);
    assert.equal(room.statistics.A.correctAnswers, 1);
    assert.equal(result.won, false);
    stopRound(room);
  }

  const accumulated = makeRoom();
  accumulated.scores.A = 80;
  start(accumulated);
  const first = correctAnswer(accumulated, "p1", 16_000);
  assert.equal(first.points, 30);
  assert.equal(accumulated.scores.A, 110);
  stopRound(accumulated);
});

test("match is won only at or above 150 and final state reveals results, not clues", () => {
  const room = makeRoom();
  room.scores.A = winningScore - 40;
  const round = start(room);
  const result = correctAnswer(room, "p1");
  assert.equal(result.correct, true);
  assert.equal(room.scores.A, winningScore);
  assert.equal(room.matchWinner, "A");
  assert.equal(round.result?.correctTeam, "A");
  assert.equal(round.result?.points, 40);
  room.phase = "match_result";
  room.matchStatus = "completed";
  const state = safeState(room, "p2");
  assert.equal(state.scores.A, winningScore);
  assert.equal(state.statistics.A.correctAnswers, 1);
  assert.equal(state.round?.result?.correctPlayer.id, round.player.id);
  assert.equal(state.round?.clue, undefined);
  assert.equal(result.won, true);
  stopRound(room);
});

test("completed matches reject gameplay and rematch resets scores, stats, and timers but keeps teams", () => {
  const room = makeRoom();
  room.scores.A = 150;
  room.statistics.A.correctAnswers = 4;
  const oldRound = start(room);
  assert.equal(buzz(room, "p1", () => undefined, () => undefined), null);
  const originalPlayer = room.players.get("p1");
  room.matchWinner = "A";
  room.matchStatus = "completed";
  room.phase = "match_result";
  room.resultTimer = setTimeout(() => assert.fail("stale result timer fired"), 60_000);
  stopRound(room);

  assert.equal(buzz(room, "p1", () => undefined, () => undefined), "This buzz is not valid.");
  assert.match(chooseAnswer(room, "p1", oldRound.player.id, () => undefined) ?? "", /cannot select/i);
  assert.ok("error" in submitAnswer(room, "p1", () => undefined));

  beginMatch(room, () => undefined, () => undefined);
  assert.equal(room.phase, "round");
  assert.equal(room.matchStatus, "playing");
  assert.equal(room.matchWinner, null);
  assert.equal(room.roundNumber, 1);
  assert.equal(room.scores.A, 0);
  assert.deepEqual(room.statistics.A, { correctAnswers: 0, wrongAnswers: 0 });
  assert.equal(room.players.get("p1")?.team, originalPlayer?.team);
  assert.equal(room.players.get("p2")?.team, "B");
  const newRound = room.round!;
  expireAnswerSelection(room, oldRound, () => assert.fail("stale answer timeout broadcast"), () => assert.fail("stale answer timeout ended rematch"));
  assert.equal(room.round, newRound);
  assert.equal(room.roundNumber, 1);
  stopRound(room);
});

test("both teams locking out ends the round, without declaring a match winner", () => {
  const room = makeRoom();
  const round = start(room);
  const wrong = [...playersById.values()].find((player) => player.id !== round.player.id)!;
  assert.equal(buzz(room, "p1", () => undefined, () => undefined), null);
  assert.equal(chooseAnswer(room, "p1", wrong.id, () => undefined), null);
  assert.equal(submitAnswer(room, "p1", () => undefined).end, false);
  assert.equal(buzz(room, "p2", () => undefined, () => undefined), null);
  assert.equal(chooseAnswer(room, "p2", wrong.id, () => undefined), null);
  assert.equal(submitAnswer(room, "p2", () => undefined).end, true);
  assert.equal(room.matchWinner, null);
  stopRound(room);
});
