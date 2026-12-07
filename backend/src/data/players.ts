import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { PlayerRecord } from "../types/game.js";

const playersPath = resolve(process.cwd(), "..", "players.json");
const parsed: unknown = JSON.parse(readFileSync(playersPath, "utf8"));

if (!Array.isArray(parsed)) throw new Error("players.json must contain an array.");

export const players = parsed as PlayerRecord[];
export const playersById = new Map(players.map((player) => [player.id, player]));

export function searchPlayers(query: string) {
  const normalized = query.trim().toLocaleLowerCase();
  if (!normalized) return [];
  return players
    .filter((player) => player.name.toLocaleLowerCase().includes(normalized))
    .sort((a, b) => Number(b.name.toLocaleLowerCase().startsWith(normalized)) - Number(a.name.toLocaleLowerCase().startsWith(normalized)) || a.name.localeCompare(b.name))
    .slice(0, 8)
    .map(({ id, name, country, role }) => ({ id, name, country, role }));
}
