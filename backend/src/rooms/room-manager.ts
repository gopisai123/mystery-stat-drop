import { randomBytes } from "node:crypto";
import type { Room, RoomPlayer } from "../types/game.js";

const rooms = new Map<string, Room>();
const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ";

function code() {
  return Array.from(randomBytes(4), (byte) => alphabet[byte % alphabet.length]).join("");
}

export function createRoom(playerId: string, socketId: string, name: string) {
  let roomCode = code();
  while (rooms.has(roomCode)) roomCode = code();
  const player: RoomPlayer = { id: playerId, socketId, name, team: null, connected: true };
  const room: Room = {
    code: roomCode, creatorId: playerId, players: new Map([[playerId, player]]),
    scores: { A: 0, B: 0 }, statistics: { A: { correctAnswers: 0, wrongAnswers: 0 }, B: { correctAnswers: 0, wrongAnswers: 0 } },
    phase: "lobby", matchStatus: "waiting", matchWinner: null, roundNumber: 0, seenPlayerIds: new Set(),
    round: null, resultTimer: null, resultEndsAt: null,
  };
  rooms.set(roomCode, room);
  return room;
}

export function getRoom(code: string) { return rooms.get(code.toUpperCase()); }

export function joinRoom(room: Room, playerId: string, socketId: string, name: string) {
  const existing = room.players.get(playerId);
  if (existing) { existing.socketId = socketId; existing.connected = true; existing.name = name || existing.name; return existing; }
  const player: RoomPlayer = { id: playerId, socketId, name, team: null, connected: true };
  room.players.set(playerId, player);
  return player;
}

export function disconnectPlayer(room: Room, playerId: string) {
  const player = room.players.get(playerId);
  if (player) { player.connected = false; player.socketId = null; }
}

export function deleteRoom(code: string) {
  rooms.delete(code);
}
