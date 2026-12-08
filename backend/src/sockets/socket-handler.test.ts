import assert from "node:assert/strict";
import { createServer, type Server as HttpServer } from "node:http";
import test from "node:test";
import { Server } from "socket.io";
import { io as createClient, type Socket } from "socket.io-client";
import { stopRound } from "../game/game-engine.js";
import { getRoom } from "../rooms/room-manager.js";
import type { Room } from "../types/game.js";
import { registerSockets } from "./socket-handler.js";

function waitForState(socket: Socket, matches: (state: any) => boolean = () => true): Promise<any> {
  return new Promise((resolve) => {
    const listener = (state: any) => {
      if (!matches(state)) return;
      socket.off("room:state", listener);
      resolve(state);
    };
    socket.on("room:state", listener);
  });
}

function connect(url: string): Promise<Socket> {
  const socket = createClient(url, { transports: ["websocket"], forceNew: true, reconnection: false });
  return new Promise((resolve, reject) => {
    socket.once("connect", () => resolve(socket));
    socket.once("connect_error", reject);
  });
}

test("room management synchronizes, enforces host controls, leaves, closes, and reconnects", async (t) => {
  const httpServer: HttpServer = createServer();
  const io = new Server(httpServer, { cors: { origin: "*" } });
  registerSockets(io);
  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  const address = httpServer.address();
  assert.ok(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}`;
  const sockets: Socket[] = [];
  let activeRoom: Room | null = null;
  t.after(async () => {
    if (activeRoom) {
      stopRound(activeRoom);
      if (activeRoom.resultTimer) clearTimeout(activeRoom.resultTimer);
    }
    for (const socket of sockets) socket.close();
    await new Promise<void>((resolve) => io.close(() => resolve()));
  });

  const creator = await connect(url);
  const teammate = await connect(url);
  const thirdPlayer = await connect(url);
  sockets.push(creator, teammate, thirdPlayer);

  const createJoined = new Promise<any>((resolve) => creator.once("room:joined", resolve));
  creator.emit("room:create", { name: "Captain" });
  const created = await createJoined;
  assert.equal(created.code.length, 4);

  const joinTeammate = new Promise<any>((resolve) => teammate.once("room:joined", resolve));
  teammate.emit("room:join", { code: created.code, name: "Partner" });
  const teammateJoined = await joinTeammate;
  const joinThird = new Promise<any>((resolve) => thirdPlayer.once("room:joined", resolve));
  thirdPlayer.emit("room:join", { code: created.code, name: "Rookie" });
  const thirdJoined = await joinThird;

  creator.emit("room:assign-team", { playerId: created.clientId, team: "A" });
  creator.emit("room:assign-team", { playerId: teammateJoined.clientId, team: "B" });
  const cannotStartYet = new Promise<any>((resolve) => creator.once("game:error", resolve));
  creator.emit("game:start");
  assert.match((await cannotStartYet).message, /every player/i);

  const nonHostAssignError = new Promise<any>((resolve) => teammate.once("game:error", resolve));
  teammate.emit("room:assign-team", { playerId: thirdJoined.clientId, team: "A" });
  assert.match((await nonHostAssignError).message, /creator/i);
  const nonHostStartError = new Promise<any>((resolve) => teammate.once("game:error", resolve));
  teammate.emit("game:start");
  assert.match((await nonHostStartError).message, /creator/i);

  const assignmentUpdates = [waitForState(creator), waitForState(teammate), waitForState(thirdPlayer)];
  creator.emit("room:assign-team", { playerId: thirdJoined.clientId, team: "A" });
  const [creatorLobbyState, teammateLobbyState, thirdLobbyState] = await Promise.all(assignmentUpdates);
  assert.equal(teammateLobbyState.players.find((player: any) => player.id === thirdJoined.clientId).team, "A");
  assert.equal(creatorLobbyState.players.find((player: any) => player.id === thirdJoined.clientId).team, "A");
  assert.equal(thirdLobbyState.players.find((player: any) => player.id === thirdJoined.clientId).team, "A");

  const started = [waitForState(creator), waitForState(teammate), waitForState(thirdPlayer)];
  creator.emit("game:start");
  const startedStates = await Promise.all(started);
  const state = startedStates[1];
  assert.deepEqual(startedStates.map((roomState) => roomState.phase), ["round", "round", "round"]);
  assert.equal(state.phase, "round");
  assert.ok(state.round.clue);
  assert.equal(state.round.remainingMs > 0, true);

  const buzzed = waitForState(teammate);
  creator.emit("game:buzz");
  assert.equal((await buzzed).round.buzzingTeam, "A");

  const room = getRoom(created.code);
  activeRoom = room ?? null;
  assert.ok(room?.round);
  room.scores.A = 110;
  const rightAnswer = room.round.player.id;
  const teammateStates: any[] = [];
  const recordTeammate = (state: any) => teammateStates.push(state);
  teammate.on("room:state", recordTeammate);
  const selected = [
    waitForState(creator, (state) => state.round?.selectedAnswerId === rightAnswer),
    waitForState(thirdPlayer, (state) => state.round?.selectedAnswerId === rightAnswer),
  ];
  creator.emit("answer:select", { playerId: rightAnswer });
  const [creatorSelected, thirdSelected] = await Promise.all(selected);
  await new Promise((resolve) => setTimeout(resolve, 50));
  teammate.off("room:state", recordTeammate);
  assert.equal(creatorSelected.round.selectedAnswerId, rightAnswer);
  assert.equal(thirdSelected.round.selectedAnswerId, rightAnswer);
  assert.equal(thirdSelected.round.selectedAnswer.name, room.round.player.name);
  assert.ok(teammateStates.length > 0);
  assert.ok(teammateStates.every((state) => state.round?.selectedAnswerId === null && state.round?.selectedAnswer === null));

  const isVictory = (state: any) => state.phase === "match_result" && state.matchStatus === "completed" && state.matchWinner === "A";
  const victoryStates = [waitForState(creator, isVictory), waitForState(teammate, isVictory), waitForState(thirdPlayer, isVictory)];
  creator.emit("answer:submit");
  const victories = await Promise.all(victoryStates);
  assert.deepEqual(victories.map((state) => [state.phase, state.matchStatus, state.matchWinner, state.scores.A]), [
    ["match_result", "completed", "A", 150],
    ["match_result", "completed", "A", 150],
    ["match_result", "completed", "A", 150],
  ]);
  assert.equal(victories[0].statistics.A.correctAnswers, 1);
  assert.equal(victories[0].round.result.correctTeam, "A");

  const completedBuzzError = new Promise<any>((resolve) => teammate.once("game:error", resolve));
  teammate.emit("game:buzz");
  assert.match((await completedBuzzError).message, /buzz/i);
  const nonHostRematchError = new Promise<any>((resolve) => teammate.once("game:error", resolve));
  teammate.emit("game:play-again");
  assert.match((await nonHostRematchError).message, /creator/i);

  const isRematch = (state: any) => state.phase === "round" && state.matchStatus === "playing" && state.scores.A === 0;
  const rematchStates = [waitForState(creator, isRematch), waitForState(teammate, isRematch), waitForState(thirdPlayer, isRematch)];
  creator.emit("game:play-again");
  const rematch = await Promise.all(rematchStates);
  assert.deepEqual(rematch.map((state) => [state.phase, state.matchStatus, state.scores.A, state.roundNumber]), [
    ["round", "playing", 0, 1],
    ["round", "playing", 0, 1],
    ["round", "playing", 0, 1],
  ]);
  assert.ok(rematch.every((state) => state.players.find((player: any) => player.id === teammateJoined.clientId).team === "B"));

  const duplicateRematchError = new Promise<any>((resolve) => creator.once("game:error", resolve));
  creator.emit("game:play-again");
  assert.match((await duplicateRematchError).message, /complete/i);

  const leaveReply = new Promise<any>((resolve) => teammate.emit("room:leave", resolve));
  const afterLeave = waitForState(creator);
  assert.deepEqual(await leaveReply, { ok: true });
  assert.equal((await afterLeave).players.some((player: any) => player.id === teammateJoined.clientId), false);

  const disconnectedState = waitForState(creator);
  thirdPlayer.close();
  assert.equal((await disconnectedState).players.find((player: any) => player.id === thirdJoined.clientId).connected, false);

  const reconnected = createClient(url, {
    transports: ["websocket"], forceNew: true, reconnection: false,
    auth: { clientId: thirdJoined.clientId },
  });
  sockets.push(reconnected);
  const reconnectedIdentity = new Promise<any>((resolve) => reconnected.once("room:joined", resolve));
  const restoredState = waitForState(reconnected);
  await new Promise<void>((resolve, reject) => {
    reconnected.once("connect", resolve);
    reconnected.once("connect_error", reject);
  });
  assert.equal((await reconnectedIdentity).clientId, thirdJoined.clientId);
  assert.equal((await restoredState).code, created.code);

  const closed = new Promise<void>((resolve) => reconnected.once("room:closed", resolve));
  const creatorLeaveReply = new Promise<any>((resolve) => creator.emit("room:leave", resolve));
  assert.deepEqual(await creatorLeaveReply, { ok: true });
  await closed;

  const roomMissing = new Promise<any>((resolve) => teammate.once("game:error", resolve));
  teammate.emit("room:join", { code: created.code, name: "Partner" });
  assert.match((await roomMissing).message, /room not found/i);
});
