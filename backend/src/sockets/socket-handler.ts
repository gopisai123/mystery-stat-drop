import type { Server, Socket } from "socket.io";
import { beginMatch, buzz, chooseAnswer, safeState, startRound, stopRound, submitAnswer } from "../game/game-engine.js";
import { searchPlayers } from "../data/players.js";
import { createRoom, deleteRoom, disconnectPlayer, getRoom, joinRoom } from "../rooms/room-manager.js";
import { resultDisplayDurationMs, type Room, type TeamId } from "../types/game.js";

type Session = { roomCode: string; playerId: string };
const sessions = new Map<string, Session>();
const validName = (value: unknown) => typeof value === "string" && value.trim().length >= 2 && value.trim().length <= 24;
const validTeam = (value: unknown): value is TeamId => value === "A" || value === "B" || value === null;
const sessionFor = (socket: Socket) => typeof socket.data.clientId === "string" ? sessions.get(socket.data.clientId) : undefined;

export function registerSockets(io: Server) {
  const emitState = (room: Room) => {
    for (const player of room.players.values()) {
      if (player.socketId) io.to(player.socketId).emit("room:state", safeState(room, player.id));
    }
  };
  const fail = (socket: Socket, message: string) => socket.emit("game:error", { message });
  const finishRound = (room: Room, reason: "time" | "lockout" | "correct") => {
    const round = room.round;
    if (!round || room.phase !== "round" || room.matchStatus !== "playing") return;
    stopRound(room);
    if (!round.result) {
      round.result = {
        correctPlayer: { id: round.player.id, name: round.player.name, country: round.player.country, role: round.player.role },
        correctTeam: null,
        points: 0,
        reason,
      };
    }
    const winner = room.matchWinner;
    room.phase = winner ? "match_result" : "round_result";
    room.matchStatus = winner ? "completed" : "round-result";
    room.resultEndsAt = winner ? null : Date.now() + resultDisplayDurationMs;
    io.to(room.code).emit("round:ended", {
      reason,
      winningTeam: winner,
      result: round.result,
      scores: room.scores,
      statistics: room.statistics,
      roundNumber: room.roundNumber,
    });
    emitState(room);

    if (!winner) {
      const completedRound = round;
      room.resultTimer = setTimeout(() => {
        if (getRoom(room.code) !== room || room.round !== completedRound || room.phase !== "round_result" || room.matchStatus !== "round-result") return;
        room.resultTimer = null;
        room.resultEndsAt = null;
        startRound(room, () => emitState(room), (nextReason) => finishRound(room, nextReason));
      }, resultDisplayDurationMs);
    }
  };

  io.on("connection", (socket) => {
    const clientId = typeof socket.handshake.auth.clientId === "string" ? socket.handshake.auth.clientId : "";
    if (clientId && sessions.has(clientId)) {
      const session = sessions.get(clientId)!;
      const room = getRoom(session.roomCode);
      if (room?.players.has(clientId)) {
        const player = room.players.get(clientId)!;
        const previousSocketId = player.socketId;
        joinRoom(room, clientId, socket.id, player.name);
        if (previousSocketId && previousSocketId !== socket.id) io.sockets.sockets.get(previousSocketId)?.disconnect(true);
        socket.join(room.code);
        socket.data.clientId = clientId;
        socket.emit("room:joined", { clientId, code: room.code });
        emitState(room);
      }
    }

    socket.on("room:create", (payload: unknown) => {
      const name = typeof payload === "object" && payload !== null && "name" in payload ? (payload as { name?: unknown }).name : undefined;
      if (!validName(name) || typeof name !== "string") return fail(socket, "Use a name between 2 and 24 characters.");
      if (typeof socket.data.clientId === "string" && sessions.has(socket.data.clientId)) return fail(socket, "Leave your current room before creating another.");
      const playerId = clientId || crypto.randomUUID();
      const room = createRoom(playerId, socket.id, name.trim());
      sessions.set(playerId, { roomCode: room.code, playerId });
      socket.data.clientId = playerId;
      socket.join(room.code);
      socket.emit("room:joined", { clientId: playerId, code: room.code });
      emitState(room);
    });

    socket.on("room:join", (payload: unknown) => {
      const values = typeof payload === "object" && payload !== null ? payload as { code?: unknown; name?: unknown } : {};
      const code = typeof values.code === "string" ? values.code : "";
      const name = values.name;
      if (!validName(name) || typeof name !== "string" || !/^[A-Z]{4}$/i.test(code)) return fail(socket, "Enter a valid name and four-letter room code.");
      if (typeof socket.data.clientId === "string" && sessions.has(socket.data.clientId)) return fail(socket, "Leave your current room before joining another.");
      const room = getRoom(code);
      if (!room) return fail(socket, "Room not found.");
      const playerId = clientId || crypto.randomUUID();
      joinRoom(room, playerId, socket.id, name.trim());
      sessions.set(playerId, { roomCode: room.code, playerId });
      socket.data.clientId = playerId;
      socket.join(room.code);
      socket.emit("room:joined", { clientId: playerId, code: room.code });
      emitState(room);
    });

    socket.on("room:assign-team", (payload: unknown) => {
      const values = typeof payload === "object" && payload !== null ? payload as { playerId?: unknown; team?: unknown } : {};
      const playerId = typeof values.playerId === "string" ? values.playerId : "";
      const team = values.team;
      const session = sessionFor(socket);
      const room = session && getRoom(session.roomCode);
      if (!room || room.creatorId !== session.playerId || room.phase !== "lobby" || !validTeam(team) || !room.players.has(playerId)) return fail(socket, "Only the creator can assign teams in the lobby.");
      room.players.get(playerId)!.team = team;
      emitState(room);
    });

    socket.on("game:start", () => {
      const session = sessionFor(socket);
      const room = session && getRoom(session.roomCode);
      if (!room || room.creatorId !== session.playerId || room.phase !== "lobby" || room.matchStatus !== "waiting") return fail(socket, "Only the creator can start this match.");
      const roster = [...room.players.values()];
      if (!roster.some((player) => player.team === "A") || !roster.some((player) => player.team === "B")) return fail(socket, "Assign at least one player to each team.");
      if (roster.some((player) => player.team === null)) return fail(socket, "Assign every player to a team before starting.");
      beginMatch(room, () => emitState(room), (reason) => finishRound(room, reason));
    });

    socket.on("game:play-again", () => {
      const session = sessionFor(socket);
      const room = session && getRoom(session.roomCode);
      if (!room || room.creatorId !== session.playerId || room.matchStatus !== "completed" || room.phase !== "match_result") return fail(socket, "Only the creator can start a rematch after the match is complete.");
      beginMatch(room, () => emitState(room), (reason) => finishRound(room, reason));
    });

    socket.on("room:leave", (acknowledge?: (response: { ok: boolean; message?: string }) => void) => {
      const respond = typeof acknowledge === "function" ? acknowledge : () => undefined;
      const playerId = socket.data.clientId;
      const session = typeof playerId === "string" ? sessions.get(playerId) : undefined;
      if (!session) { socket.data.clientId = undefined; respond({ ok: true }); return; }
      const room = getRoom(session.roomCode);
      if (!room) { sessions.delete(session.playerId); socket.leave(session.roomCode); socket.data.clientId = undefined; respond({ ok: true }); return; }
      if (room.creatorId === session.playerId) {
        stopRound(room);
        if (room.resultTimer) clearTimeout(room.resultTimer);
        room.resultTimer = null;
        room.resultEndsAt = null;
        room.matchStatus = "closed";
        io.to(room.code).emit("room:closed");
        for (const member of room.players.values()) {
          sessions.delete(member.id);
          if (member.socketId) {
            const memberSocket = io.sockets.sockets.get(member.socketId);
            if (memberSocket) {
              memberSocket.leave(room.code);
              memberSocket.data.clientId = undefined;
            }
          }
        }
        deleteRoom(room.code);
        socket.data.clientId = undefined;
        respond({ ok: true });
        return;
      }
      room.players.delete(session.playerId);
      sessions.delete(session.playerId);
      socket.leave(room.code);
      socket.data.clientId = undefined;
      if (room.players.size === 0) {
        stopRound(room);
        if (room.resultTimer) clearTimeout(room.resultTimer);
        room.resultTimer = null;
        room.resultEndsAt = null;
        room.matchStatus = "closed";
        deleteRoom(room.code);
      } else emitState(room);
      respond({ ok: true });
    });

    socket.on("game:buzz", () => {
      const session = sessionFor(socket);
      const room = session && getRoom(session.roomCode);
      if (!room) return fail(socket, "Join a room first.");
      const error = buzz(room, session.playerId, () => emitState(room), (reason) => finishRound(room, reason));
      if (error) fail(socket, error);
      else emitState(room);
    });

    socket.on("players:search", (payload: unknown, callback: ((results: unknown[]) => void) | undefined) => {
      const respond = typeof callback === "function" ? callback : () => undefined;
      const query = typeof payload === "object" && payload !== null && "query" in payload ? (payload as { query?: unknown }).query : undefined;
      const session = sessionFor(socket);
      const room = session && getRoom(session.roomCode);
      const player = room?.players.get(session?.playerId ?? "");
      if (!room?.round || room.phase !== "round" || !player?.team || room.round.buzzingTeam !== player.team) return respond([]);
      respond(searchPlayers(typeof query === "string" ? query : ""));
    });

    socket.on("answer:select", (payload: unknown) => {
      const playerId = typeof payload === "object" && payload !== null && "playerId" in payload ? (payload as { playerId?: unknown }).playerId : undefined;
      const session = sessionFor(socket);
      const room = session && getRoom(session.roomCode);
      if (!room || typeof playerId !== "string") return fail(socket, "Join a room first.");
      const error = chooseAnswer(room, session.playerId, playerId, (reason) => finishRound(room, reason));
      if (error) fail(socket, error);
      else emitState(room);
    });

    socket.on("answer:submit", () => {
      const session = sessionFor(socket);
      const room = session && getRoom(session.roomCode);
      if (!room || !session) return fail(socket, "Join a room first.");
      const result = submitAnswer(room, session.playerId, (reason) => finishRound(room, reason));
      if ("error" in result && result.error) return fail(socket, result.error);
      if (result.correct) finishRound(room, "correct");
      else if (result.end) finishRound(room, "lockout");
      else {
        io.to(room.code).emit("answer:wrong", { team: room.players.get(session.playerId)?.team });
        emitState(room);
      }
    });

    socket.on("disconnect", () => {
      const session = sessionFor(socket);
      const room = session && getRoom(session.roomCode);
      const player = room?.players.get(session?.playerId ?? "");
      if (room && player?.socketId === socket.id) {
        disconnectPlayer(room, session!.playerId);
        emitState(room);
      }
    });
  });
}
