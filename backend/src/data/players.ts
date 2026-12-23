import afghanistanPlayers from "./players/afghanistan.json" with { type: "json" };
import australiaPlayers from "./players/australia.json" with { type: "json" };
import bangladeshPlayers from "./players/bangladesh.json" with { type: "json" };
import englandPlayers from "./players/england.json" with { type: "json" };
import indiaPlayers from "./players/india.json" with { type: "json" };
import newZealandPlayers from "./players/new-zealand.json" with { type: "json" };
import othersPlayers from "./players/others.json" with { type: "json" };
import pakistanPlayers from "./players/pakistan.json" with { type: "json" };
import southAfricaPlayers from "./players/south-africa.json" with { type: "json" };
import sriLankaPlayers from "./players/sri-lanka.json" with { type: "json" };
import westIndiesPlayers from "./players/west-indies.json" with { type: "json" };
import type { PlayerRecord } from "../types/game.js";

// Each country file is a plain array of players. `others` holds every country
// without a dedicated file. Keep this list in sync when adding a country file.
const datasets: unknown[] = [
  afghanistanPlayers,
  australiaPlayers,
  bangladeshPlayers,
  englandPlayers,
  indiaPlayers,
  newZealandPlayers,
  othersPlayers,
  pakistanPlayers,
  southAfricaPlayers,
  sriLankaPlayers,
  westIndiesPlayers,
];

for (const dataset of datasets) {
  if (!Array.isArray(dataset)) throw new Error("Each country dataset must contain an array.");
}

export const players = datasets.flat() as PlayerRecord[];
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
