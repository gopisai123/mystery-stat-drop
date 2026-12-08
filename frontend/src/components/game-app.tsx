"use client";

import { io, type Socket } from "socket.io-client";
import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { Check, Copy, Search, Signal, Zap } from "lucide-react";
import { useEffect, useRef, useState, type TouchEvent as ReactTouchEvent } from "react";
import LandingPage from "./landing-page";

type Team = "A" | "B" | null;
type Result = { id: string; name: string; country: string; role: string };
type TeamStats = { correctAnswers: number; wrongAnswers: number };
type RoundResult = { correctPlayer: Result; correctTeam: "A" | "B" | null; points: number; reason: "correct" | "time" | "lockout" };
type State = { code: string; creatorId: string; phase: "lobby" | "round" | "round_result" | "match_result"; matchStatus: "waiting" | "playing" | "round-result" | "completed"; matchWinner: "A" | "B" | null; roundNumber: number; scores: { A: number; B: number }; statistics: { A: TeamStats; B: TeamStats }; resultRemainingMs: number; players: { id: string; name: string; team: Team; connected: boolean }[]; round: null | { clue?: { difficulty: string; text: string }; clueIndex: number; remainingMs: number; answerRemainingMs: number; buzzingTeam: Team; lockedTeams: ("A" | "B")[]; selectedAnswerId: string | null; result?: RoundResult } };
type SearchResult = Result;

const configuredServerUrl = process.env.NEXT_PUBLIC_GAME_SERVER_URL?.trim();
const candidateServerUrl = configuredServerUrl || (process.env.NODE_ENV === "development" ? "http://localhost:4000" : "");
const serverUrl = (() => {
  if (!candidateServerUrl) return "";
  try {
    const url = new URL(candidateServerUrl);
    return url.protocol === "http:" || url.protocol === "https:" ? url.origin : "";
  } catch {
    return "";
  }
})();
const clientKey = "mystery-stat-drop-client-id";

function getClientId() { const value = localStorage.getItem(clientKey); if (value) return value; return ""; }

function createGameSocket(): Socket | null {
  if (typeof window === "undefined") return null;
  if (!serverUrl) {
    console.error("NEXT_PUBLIC_GAME_SERVER_URL must be an absolute HTTP(S) URL in production.");
    return null;
  }
  return io(serverUrl, {
    autoConnect: false,
    path: "/socket.io/",
    transports: ["polling", "websocket"],
    upgrade: true,
    auth: { clientId: getClientId() },
  });
}

export default function GameApp() {
  const [socket] = useState<Socket | null>(createGameSocket); const [state, setState] = useState<State | null>(null); const [clientId, setClientId] = useState(""); const [mode, setMode] = useState<"create" | "join" | null>(null); const [name, setName] = useState(""); const [code, setCode] = useState(""); const [error, setError] = useState(""); const [query, setQuery] = useState(""); const [results, setResults] = useState<SearchResult[]>([]);
  const [connected, setConnected] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [roomNotice, setRoomNotice] = useState("");
  useEffect(() => { const openCreate = () => setMode("create"); const openJoin = () => setMode("join"); window.addEventListener("mystery:create-room", openCreate); window.addEventListener("mystery:join-room", openJoin); return () => { window.removeEventListener("mystery:create-room", openCreate); window.removeEventListener("mystery:join-room", openJoin); }; }, []);
  useEffect(() => { if (!socket) return; socket.on("connect", () => setConnected(true)); socket.on("disconnect", () => setConnected(false)); socket.on("room:joined", ({ clientId: id }: { clientId: string }) => { localStorage.setItem(clientKey, id); socket.auth = { clientId: id }; setClientId(id); setRoomNotice(""); }); socket.on("room:state", (next: State) => setState(next)); socket.on("room:closed", () => { setState(null); setClientId(""); localStorage.removeItem(clientKey); setRoomNotice("The room creator closed this room."); }); socket.on("game:error", ({ message }: { message: string }) => setError(message)); socket.connect(); return () => { socket.close(); }; }, [socket]);
  const me = state?.players.find((player) => player.id === clientId); const canAnswer = Boolean(state?.phase === "round" && me?.team && state.round?.buzzingTeam === me.team);
  const updateQuery = (value: string) => { setQuery(value); if (value.trim().length === 0) setResults([]); };
  useEffect(() => {
    if (!socket || !canAnswer || query.trim().length === 0) return;
    const timer = window.setTimeout(() => {
      socket.emit("players:search", { query }, (found: SearchResult[]) => setResults(found));
    }, 120);
    return () => window.clearTimeout(timer);
  }, [socket, query, canAnswer]);
  useEffect(() => {
    if (!error) return;
    const timer = window.setTimeout(() => setError(""), 4000);
    return () => window.clearTimeout(timer);
  }, [error]);
  const start = () => { setError(""); if (!socket) return; if (mode === "create") socket.emit("room:create", { name }); else socket.emit("room:join", { code: code.toUpperCase(), name }); };
  const leaveRoom = () => {
    if (!state || !socket || leaving) return;
    const creator = state.creatorId === clientId;
    const message = creator
      ? state.phase === "lobby"
        ? "Leaving as host will close this lobby for everyone. Continue?"
        : "Leaving as host will close this match for everyone. Continue?"
      : state.phase === "lobby"
        ? "Leave this room?"
        : "Leaving now removes you from the ongoing match. Continue?";
    if (!window.confirm(message)) return;
    if (!socket.connected) {
      setError("You are disconnected. Reconnect before leaving so the server can update the room.");
      return;
    }
    setLeaving(true);
    socket.timeout(4000).emit("room:leave", (timeoutError: Error | null, response: { ok: boolean; message?: string }) => {
      setLeaving(false);
      if (timeoutError || !response?.ok) {
        setError(response?.message ?? "Could not leave the room. Please try again.");
        return;
      }
      setState(null);
      setClientId("");
      localStorage.removeItem(clientKey);
      setError("");
      setQuery("");
      setResults([]);
    });
  };
  if (!state) return <><LandingPage />{roomNotice && <p role="status" className="fixed bottom-5 left-1/2 z-30 -translate-x-1/2 border border-[#52614f] bg-[#1c211e] px-4 py-3 text-center text-sm text-[#f2f1e9]">{roomNotice}</p>}<AnimatePresence>{mode && <EntryModal mode={mode} setMode={setMode} name={name} setName={setName} code={code} setCode={setCode} error={error} start={start} connected={connected} />}</AnimatePresence></>;
  if (state.phase === "lobby") return <Lobby state={state} clientId={clientId} socket={socket} error={error} leaving={leaving} onLeave={leaveRoom} onHome={leaveRoom} />;
  if (state.phase === "match_result") return <VictoryScreen state={state} clientId={clientId} socket={socket} error={error} leaving={leaving} leaveRoom={leaveRoom} onHome={leaveRoom} />;
  return <GameScreen state={state} me={me} socket={socket} query={query} setQuery={updateQuery} results={results} canAnswer={canAnswer} connected={connected} error={error} onHome={leaveRoom} />;
}

function EntryModal({ mode, setMode, name, setName, code, setCode, error, start, connected }: { mode: "create" | "join"; setMode: (v: null) => void; name: string; setName: (v: string) => void; code: string; setCode: (v: string) => void; error: string; start: () => void; connected: boolean }) { return <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-50 grid place-items-center bg-black/75 p-5"><motion.div initial={{ y: 16 }} animate={{ y: 0 }} className="max-h-[calc(100dvh-2.5rem)] w-full max-w-md overflow-y-auto border border-[#4c5b50] bg-[#1c211e] p-6"><p className="text-xs font-bold tracking-[.2em] text-[#c6f36a]">MATCHDAY ENTRY</p><h2 className="mt-3 text-3xl font-black">{mode === "create" ? "CREATE A ROOM" : "JOIN THE ROOM"}</h2><p className={`mt-3 text-xs font-bold ${connected ? "text-[#c6f36a]" : "text-red-300"}`}>{connected ? "SERVER CONNECTED" : "CONNECTING TO SERVER..."}</p><label className="mt-7 block text-xs font-bold tracking-wider text-[#a5aba3]">YOUR DISPLAY NAME<input value={name} onChange={(event) => setName(event.target.value)} maxLength={24} className="mt-2 w-full border border-[#465249] bg-[#101211] px-4 py-3 text-base outline-none focus:border-[#c6f36a]" placeholder="e.g. CoverDrive92" /></label>{mode === "join" && <label className="mt-4 block text-xs font-bold tracking-wider text-[#a5aba3]">ROOM CODE<input value={code} onChange={(event) => setCode(event.target.value.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4))} className="mt-2 w-full border border-[#465249] bg-[#101211] px-4 py-3 font-mono text-xl tracking-[.35em] outline-none focus:border-[#c6f36a]" placeholder="ABCD" /></label>}{error && <p className="mt-4 text-sm text-red-300">{error}</p>}<div className="mt-7 flex gap-3"><button disabled={!connected} onClick={start} className="min-h-12 flex-1 bg-[#c6f36a] px-4 text-sm font-bold text-[#101211] disabled:cursor-not-allowed disabled:opacity-50">{mode === "create" ? "CREATE ROOM" : "JOIN ROOM"}</button><button onClick={() => setMode(null)} className="min-h-12 border border-[#465249] px-4 text-sm font-bold">CANCEL</button></div></motion.div></motion.div>; }

function Lobby({ state, clientId, socket, error, leaving, onLeave, onHome }: { state: State; clientId: string; socket: Socket | null; error: string; leaving: boolean; onLeave: () => void; onHome: () => void }) {
  const creator = state.creatorId === clientId;
  const teamA = state.players.filter((player) => player.team === "A");
  const teamB = state.players.filter((player) => player.team === "B");
  const unassigned = state.players.filter((player) => player.team === null);
  const validTeams = teamA.length > 0 && teamB.length > 0 && unassigned.length === 0;
  const assign = (playerId: string, team: Team) => socket?.emit("room:assign-team", { playerId, team });
  const startExplanation = teamA.length === 0 || teamB.length === 0
    ? "Assign at least one player to both teams to start."
    : unassigned.length > 0
      ? "Assign every player to a team before starting."
      : "";

  return <Shell code={state.code} onHome={onHome}>
    <header className="flex flex-col justify-between gap-5 border-b border-[#344038] pb-6 sm:flex-row sm:items-end">
      <div>
        <p className="text-xs font-bold tracking-[.2em] text-[#c6f36a]">PRIVATE LOBBY</p>
        <h1 className="mt-2 text-4xl font-black tracking-[-.05em]">PICK YOUR XI.</h1>
        <p className="mt-3 text-sm text-[#a5aba3]">{creator ? "You are the room host." : "Waiting for the room host to set up teams."}</p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Code code={state.code} />
        <button disabled={leaving} onClick={onLeave} className="min-h-12 border border-[#465249] px-4 text-sm font-bold hover:border-[#c6f36a] disabled:opacity-50">{leaving ? "LEAVING..." : "LEAVE ROOM"}</button>
      </div>
    </header>
    <section className="mt-6 border border-[#344038] bg-[#1c211e] p-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div><p className="text-xs font-bold tracking-[.16em] text-[#a5aba3]">ROOM CODE</p><p className="mt-1 font-mono text-3xl font-black tracking-[.25em] text-[#c6f36a]">{state.code}</p></div>
        <p className="text-sm text-[#a5aba3]">{state.players.length} players <span className="px-2 text-[#465249]">·</span>{unassigned.length} waiting for teams</p>
      </div>
      <p className="mt-4 text-sm text-[#a5aba3]">{creator ? "Assign each player to Team A or Team B. Use the controls beside their name to move or unassign them." : "The host is assigning players. Team updates will appear here automatically."}</p>
    </section>
    <div className="mt-8 grid gap-6 lg:grid-cols-2">
      <TeamPanel label="TEAM A" players={teamA} creator={creator} hostId={state.creatorId} assign={assign} />
      <TeamPanel label="TEAM B" players={teamB} creator={creator} hostId={state.creatorId} assign={assign} />
    </div>
    <section className="mt-6 border border-dashed border-[#465249] p-5">
      <div className="flex items-center justify-between gap-3"><p className="text-xs font-bold tracking-[.16em] text-[#a5aba3]">UNASSIGNED PLAYERS</p><span className="font-mono text-[#c6f36a]">{unassigned.length}</span></div>
      <div className="mt-3 flex flex-wrap gap-2">
        {unassigned.map((player) => <PlayerChip key={player.id} player={player} creator={creator} hostId={state.creatorId} assign={assign} />)}
        {!unassigned.length && <p className="text-sm text-[#758078]">Everyone has been assigned.</p>}
      </div>
      {!creator && unassigned.length > 0 && <p className="mt-3 text-sm text-[#a5aba3]">Waiting for the host to assign these players.</p>}
    </section>
    {error && <p role="alert" className="mt-5 text-sm text-red-300">{error}</p>}
    {creator ? <div className="mt-8">
      <button disabled={!validTeams || leaving} onClick={() => socket?.emit("game:start")} className="inline-flex min-h-13 items-center gap-3 bg-[#c6f36a] px-6 text-sm font-black text-[#101211] disabled:cursor-not-allowed disabled:opacity-40"><Zap className="size-4 fill-current" />START MATCH</button>
      {!validTeams && <p className="mt-3 text-sm text-[#a5aba3]">{startExplanation}</p>}
    </div> : <p className="mt-8 text-sm text-[#a5aba3]">Waiting for the host to assign teams and start the match.</p>}
  </Shell>;
}

function TeamPanel({ label, players, creator, hostId, assign }: { label: string; players: State["players"]; creator: boolean; hostId: string; assign: (id: string, team: Team) => void }) {
  return <section className="border border-[#344038] bg-[#1c211e]">
    <div className="flex items-center justify-between border-b border-[#344038] px-5 py-4"><b className="text-sm tracking-[.14em]">{label}</b><span className="font-mono text-[#c6f36a]">{players.length} players</span></div>
    <div className="min-h-32 p-3">
      {players.map((player) => <PlayerChip key={player.id} player={player} creator={creator} hostId={hostId} assign={assign} />)}
      {!players.length && <p className="p-3 text-sm text-[#758078]">Waiting for selection</p>}
    </div>
  </section>;
}

function PlayerChip({ player, creator, hostId, assign }: { player: State["players"][number]; creator: boolean; hostId: string; assign: (id: string, team: Team) => void }) {
  return <div className="m-1 flex flex-wrap items-center gap-2 border border-[#465249] px-3 py-2 text-sm">
    <i aria-label={player.connected ? "Online" : "Offline"} className={`size-2 rounded-full ${player.connected ? "bg-[#c6f36a]" : "bg-[#758078]"}`} />
    <span>{player.name}</span>
    {player.id === hostId && <span className="border border-[#52614f] px-2 py-0.5 text-[9px] font-bold tracking-wider text-[#c6f36a]">HOST</span>}
    {creator && player.team === null && <span className="ml-auto flex gap-2"><button onClick={() => assign(player.id, "A")} className="border border-[#465249] px-2 py-1 text-[10px] font-bold hover:border-[#c6f36a]">TEAM A</button><button onClick={() => assign(player.id, "B")} className="border border-[#465249] px-2 py-1 text-[10px] font-bold hover:border-[#c6f36a]">TEAM B</button></span>}
    {creator && player.team !== null && <span className="ml-auto flex gap-2">
      <button onClick={() => assign(player.id, player.team === "A" ? "B" : "A")} className="border border-[#465249] px-2 py-1 text-[10px] font-bold hover:border-[#c6f36a]">MOVE TO {player.team === "A" ? "B" : "A"}</button>
      <button onClick={() => assign(player.id, null)} className="border border-[#465249] px-2 py-1 text-[10px] font-bold hover:border-red-300">UNASSIGN</button>
    </span>}
  </div>;
}

function GameScreen({ state, me, socket, query, setQuery, results, canAnswer, connected, error, onHome }: { state: State; me: State["players"][number] | undefined; socket: Socket | null; query: string; setQuery: (v: string) => void; results: SearchResult[]; canAnswer: boolean; connected: boolean; error: string; onHome: () => void }) {
  const round = state.round!;
  const seconds = Math.max(0, Math.ceil(round.remainingMs / 1000));
  const answerSeconds = Math.max(0, Math.ceil(round.answerRemainingMs / 1000));
  const teamStatus = me?.team === null || !me?.team
    ? "UNASSIGNED"
    : round.lockedTeams.includes(me.team)
      ? "LOCKED OUT"
      : round.buzzingTeam === me.team
        ? "ANSWERING"
        : round.buzzingTeam
          ? `TEAM ${round.buzzingTeam} ANSWERING`
          : "ELIGIBLE TO BUZZ";
  const myTeam = me?.team ?? null;
  const showBuzz = state.phase === "round" && !round.buzzingTeam && myTeam !== null && !round.lockedTeams.includes(myTeam);
  return <Shell code={state.code} onHome={onHome}>
    <div className="grid grid-cols-2 gap-px bg-[#344038]"><Score name="TEAM A" score={state.scores.A} active={round.buzzingTeam === "A"} locked={round.lockedTeams.includes("A")} /><Score name="TEAM B" score={state.scores.B} active={round.buzzingTeam === "B"} locked={round.lockedTeams.includes("B")} /></div>
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border border-[#344038] bg-[#171b18] px-4 py-3 text-xs font-bold tracking-wider">
      <span>ROUND {String(state.roundNumber).padStart(2, "0")}</span>
      <span className={round.buzzingTeam ? "text-[#c6f36a]" : "text-[#a5aba3]"}>{round.buzzingTeam ? `TEAM ${round.buzzingTeam} HAS BUZZED` : teamStatus}</span>
    </div>
    <div className={`mt-6 grid gap-6 lg:mt-8 lg:grid-cols-[1fr_.7fr] lg:gap-7 ${showBuzz ? "max-lg:pb-44" : ""}`}>
      <section className="border border-[#3b473e] bg-[#1c211e]">
        <div className="flex items-center justify-between border-b border-[#344038] px-5 py-4 text-xs font-bold tracking-[.14em]"><span>MYSTERY STAT-DROP</span><span className={`font-mono text-2xl ${seconds <= 10 ? "text-red-300" : "text-[#c6f36a]"}`}>00:{String(seconds).padStart(2, "0")}</span></div>
        {round.clue && <motion.div key={round.clueIndex} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="p-5 sm:p-8 lg:p-10"><p className="text-xs font-bold tracking-[.18em] text-[#c6f36a]">{round.clue.difficulty.toUpperCase()} CLUE // {round.clueIndex + 1}/4</p><p className="mt-5 break-words text-xl font-bold leading-snug sm:mt-6 sm:text-2xl lg:text-3xl">{round.clue.text}</p></motion.div>}
      </section>
      <aside className="border border-[#3b473e] p-5">
        <p className="text-xs font-bold tracking-[.16em] text-[#a5aba3]">YOUR TEAM</p><p className="mt-2 text-xl font-black">{me?.team ? `TEAM ${me.team}` : "SPECTATOR"}</p>
        {showBuzz && <BuzzButton connected={connected} error={error} onBuzz={() => socket?.emit("game:buzz")} />}
        {canAnswer && <AnswerPanel socket={socket} query={query} setQuery={setQuery} results={results} selectedAnswerId={round.selectedAnswerId} answerSeconds={answerSeconds} error={error} />}
        {round.lockedTeams.includes(me?.team as "A" | "B") && <p className="mt-8 text-sm font-bold text-red-300">YOUR TEAM IS LOCKED OUT THIS ROUND.</p>}
        {error && <p className="mt-5 text-sm text-red-300">{error}</p>}
      </aside>
    </div>
    {state.phase === "round_result" && round.result && <motion.section initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="mt-7 border border-[#c6f36a] bg-[#1c211e] p-6">
      <p className="text-xs font-bold tracking-[.18em] text-[#c6f36a]">ROUND {String(state.roundNumber).padStart(2, "0")} RESULT</p>
      <h2 className="mt-2 text-3xl font-black">{round.result.correctPlayer.name}</h2>
      <p className="mt-2 text-sm text-[#a5aba3]">{round.result.correctPlayer.country} · {round.result.correctPlayer.role}</p>
      <p className="mt-4 text-sm font-bold">{round.result.correctTeam ? `TEAM ${round.result.correctTeam} ANSWERED CORRECTLY · +${round.result.points} POINTS` : round.result.reason === "time" ? "TIME EXPIRED · NO POINTS AWARDED" : "BOTH TEAMS LOCKED OUT · NO POINTS AWARDED"}</p>
      <div className="mt-5 grid grid-cols-2 gap-3"><p className="border border-[#344038] p-3 text-sm">TEAM A <b className="float-right font-mono text-xl">{state.scores.A}</b></p><p className="border border-[#344038] p-3 text-sm">TEAM B <b className="float-right font-mono text-xl">{state.scores.B}</b></p></div>
      <p className="mt-4 text-xs text-[#8b948b]">NEXT ROUND STARTS AUTOMATICALLY IN 5 SECONDS</p>
    </motion.section>}
  </Shell>;
}

function useKeyboardInset() {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const update = () => {
      const next = Math.max(0, Math.round(window.innerHeight - viewport.height - viewport.offsetTop));
      setInset(next > 80 ? next : 0);
    };
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
    };
  }, []);
  return inset;
}

function BuzzButton({ connected, error, onBuzz }: { connected: boolean; error: string; onBuzz: () => void }) {
  const fired = useRef(false);
  const fire = () => {
    if (fired.current) return;
    fired.current = true;
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") navigator.vibrate(30);
    onBuzz();
    window.setTimeout(() => { fired.current = false; }, 900);
  };
  return <div className="max-lg:fixed max-lg:inset-x-0 max-lg:bottom-[max(1rem,env(safe-area-inset-bottom))] max-lg:z-40 max-lg:flex max-lg:justify-center lg:mt-8">
    <div className="flex flex-col items-center gap-2">
      {error && <p role="alert" className="max-w-xs text-center text-xs font-bold text-red-300 lg:hidden">{error}</p>}
      <button
        type="button"
        disabled={!connected}
        aria-label={connected ? "Buzz in for your team" : "Reconnecting to the game server"}
        onPointerDown={(event) => { if (event.pointerType === "mouse") return; event.preventDefault(); fire(); }}
        onClick={fire}
        className="grid size-36 touch-manipulation select-none place-items-center rounded-full border-8 border-[#c6f36a] bg-[#c6f36a] text-center text-lg font-black leading-tight text-[#101211] shadow-[0_0_45px_rgba(198,243,106,.18)] transition-transform active:scale-95 disabled:cursor-not-allowed disabled:border-[#5a665c] disabled:bg-[#5a665c] disabled:shadow-none sm:size-40"
      >
        {connected ? <>BUZZ<br />IN</> : <>RECONNECTING…</>}
      </button>
    </div>
  </div>;
}

function AnswerPanel({ socket, query, setQuery, results, selectedAnswerId, answerSeconds, error }: { socket: Socket | null; query: string; setQuery: (v: string) => void; results: SearchResult[]; selectedAnswerId: string | null; answerSeconds: number; error: string }) {
  const inset = useKeyboardInset();
  const pendingSelection = useRef<string | null>(null);
  const submitLocked = useRef(false);
  const touchStart = useRef<{ id: string; y: number } | null>(null);
  const submitStartY = useRef<number | null>(null);
  const select = (id: string) => {
    if (pendingSelection.current === id) return;
    pendingSelection.current = id;
    socket?.emit("answer:select", { playerId: id });
    window.setTimeout(() => { if (pendingSelection.current === id) pendingSelection.current = null; }, 700);
  };
  const submit = () => {
    if (submitLocked.current || !selectedAnswerId) return;
    submitLocked.current = true;
    socket?.emit("answer:submit");
    window.setTimeout(() => { submitLocked.current = false; }, 1200);
  };
  const startTouch = (id: string, event: ReactTouchEvent<HTMLButtonElement>) => {
    touchStart.current = { id, y: event.touches[0]?.clientY ?? 0 };
  };
  const endTouch = (id: string, event: ReactTouchEvent<HTMLButtonElement>) => {
    const press = touchStart.current;
    touchStart.current = null;
    if (!press || press.id !== id) return;
    const endY = event.changedTouches[0]?.clientY ?? press.y;
    if (Math.abs(endY - press.y) > 12) return;
    select(id);
  };
  return <div
    style={{ bottom: inset ? `${inset}px` : undefined, maxHeight: inset ? `calc(100dvh - ${inset}px - 8px)` : undefined }}
    className="max-lg:fixed max-lg:inset-x-0 max-lg:z-40 max-lg:overflow-y-auto max-lg:border-t max-lg:border-[#3b473e] max-lg:bg-[#171b18] max-lg:p-4 max-lg:pb-[max(1rem,env(safe-area-inset-bottom))] max-lg:shadow-[0_-24px_60px_rgba(0,0,0,.5)] lg:mt-6"
  >
    <div className="flex items-center justify-between gap-3">
      <p className="text-sm font-bold text-[#c6f36a]">YOUR TEAM HAS THE FLOOR</p>
      <p className="font-mono text-lg">00:{String(answerSeconds).padStart(2, "0")}</p>
    </div>
    <label className="relative mt-3 block">
      <Search className="absolute left-3 top-3.5 size-4 text-[#8b948b]" />
      <input
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        inputMode="search"
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        enterKeyHint="search"
        className="w-full border border-[#465249] bg-[#101211] py-3 pl-10 pr-3 text-base outline-none focus:border-[#c6f36a]"
        placeholder="Search canonical player name"
      />
    </label>
    <div className="mt-2 max-h-[32dvh] overflow-auto overscroll-contain border border-[#465249] lg:max-h-44">
      {results.map((p) => <button
        key={p.id}
        type="button"
        aria-pressed={p.id === selectedAnswerId}
        onTouchStart={(event) => startTouch(p.id, event)}
        onTouchEnd={(event) => endTouch(p.id, event)}
        onClick={() => select(p.id)}
        className={`flex w-full touch-manipulation items-center justify-between gap-3 border-b border-[#344038] px-3 py-3 text-left text-sm last:border-b-0 hover:bg-[#293129] ${p.id === selectedAnswerId ? "bg-[#c6f36a] text-[#101211]" : ""}`}
      >
        <span className="font-bold">{p.name}</span>
        <span className="shrink-0 text-xs opacity-70">{p.country} · {p.role}</span>
      </button>)}
      {query.trim().length > 0 && results.length === 0 && <p className="px-3 py-3 text-sm text-[#758078]">No matching players.</p>}
      {query.trim().length === 0 && <p className="px-3 py-3 text-sm text-[#758078]">Start typing to find the player.</p>}
    </div>
    {error && <p role="alert" className="mt-2 text-sm text-red-300">{error}</p>}
    <button
      type="button"
      disabled={!selectedAnswerId}
      onTouchStart={(event) => { submitStartY.current = event.touches[0]?.clientY ?? null; }}
      onTouchEnd={(event) => {
        const startY = submitStartY.current;
        submitStartY.current = null;
        if (startY !== null && Math.abs((event.changedTouches[0]?.clientY ?? startY) - startY) > 12) return;
        event.preventDefault();
        submit();
      }}
      onClick={submit}
      className="mt-3 min-h-12 w-full touch-manipulation bg-[#c6f36a] px-4 text-sm font-black text-[#101211] disabled:cursor-not-allowed disabled:opacity-40"
    >
      {selectedAnswerId ? "SUBMIT TEAM ANSWER" : "SELECT A PLAYER TO SUBMIT"}
    </button>
  </div>;
}

function VictoryScreen({ state, clientId, socket, error, leaving, leaveRoom, onHome }: { state: State; clientId: string; socket: Socket | null; error: string; leaving: boolean; leaveRoom: () => void; onHome: () => void }) {
  const winner = state.matchWinner;
  if (!winner) return null;
  const host = state.creatorId === clientId;
  return <main className="relative flex min-h-dvh items-start overflow-x-hidden bg-[#101211] px-5 py-8 text-[#f2f1e9] sm:items-center sm:px-8">
    <div className="pointer-events-none absolute -top-32 left-1/2 size-[36rem] -translate-x-1/2 rounded-full bg-[#c6f36a]/[.07] blur-3xl" />
    <motion.section initial={{ opacity: 0, y: 18, scale: .98 }} animate={{ opacity: 1, y: 0, scale: 1 }} className="relative mx-auto w-full max-w-4xl border border-[#59684c] bg-[#171b18] p-6 shadow-2xl shadow-black/40 sm:p-10">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#344038] pb-5">
        <Link href="/" onClick={(event) => { if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) { event.preventDefault(); onHome(); } }} className="flex items-center gap-2 text-xs font-bold tracking-[.18em] text-[#c6f36a]"><Signal className="size-4" />MYSTERY STAT-DROP</Link>
        <span className="font-mono text-sm text-[#a5aba3]">ROOM {state.code}</span>
      </div>
      <p className="mt-8 text-xs font-black tracking-[.28em] text-[#c6f36a]">FULL TIME · MATCH COMPLETE</p>
      <h1 className="mt-3 text-5xl font-black tracking-[-.06em] text-[#c6f36a] sm:text-7xl">WINNER</h1>
      <h2 className="mt-2 text-3xl font-black sm:text-4xl">TEAM {winner}</h2>
      <p className="mt-2 text-sm text-[#a5aba3]">{state.roundNumber} rounds played</p>
      <div className="mt-8 grid gap-4 sm:grid-cols-2">
        {(["A", "B"] as const).map((teamId) => <section key={teamId} className={`border p-5 ${teamId === winner ? "border-[#c6f36a] bg-[#20271e]" : "border-[#344038] bg-[#1c211e]"}`}>
          <div className="flex items-center justify-between"><h3 className="text-sm font-bold tracking-[.15em]">TEAM {teamId}{teamId === winner ? " · WINNER" : ""}</h3><span className="font-mono text-3xl font-black">{state.scores[teamId]}</span></div>
          <p className="mt-5 text-xs font-bold tracking-wider text-[#a5aba3]">PLAYERS</p>
          <p className="mt-2 text-sm leading-6">{state.players.filter((player) => player.team === teamId).map((player) => player.name).join(", ") || "No players"}</p>
          <div className="mt-5 grid grid-cols-2 gap-3 border-t border-[#344038] pt-4 text-xs">
            <p>CORRECT <b className="float-right text-[#c6f36a]">{state.statistics[teamId].correctAnswers}</b></p>
            <p>WRONG <b className="float-right text-red-300">{state.statistics[teamId].wrongAnswers}</b></p>
          </div>
        </section>)}
      </div>
      {error && <p role="alert" className="mt-5 text-sm text-red-300">{error}</p>}
      <div className="mt-8 flex flex-col gap-3 sm:flex-row">
        {host && <button onClick={() => socket?.emit("game:play-again")} className="min-h-12 bg-[#c6f36a] px-6 text-sm font-black text-[#101211]">REMATCH</button>}
        <button disabled={leaving} onClick={leaveRoom} className="min-h-12 border border-[#465249] px-6 text-sm font-bold disabled:opacity-50">{leaving ? "RETURNING..." : "RETURN HOME"}</button>
      </div>
      {!host && <p className="mt-4 text-sm text-[#a5aba3]">Waiting for the host to start a rematch, or return home to leave this room.</p>}
    </motion.section>
  </main>;
}

function Score({ name, score, active, locked }: { name: string; score: number; active: boolean; locked: boolean }) { return <div className={`min-w-0 bg-[#1c211e] p-4 sm:p-5 ${active ? "ring-1 ring-[#c6f36a]" : ""}`}><p className="truncate text-xs font-bold tracking-[.15em] text-[#a5aba3]">{name}{locked ? " · LOCKED" : ""}</p><p className="mt-2 font-mono text-3xl font-black text-[#f2f1e9] sm:text-4xl">{score}</p></div>; }
function Code({ code }: { code: string }) { const [copied, setCopied] = useState(false); return <button aria-label={copied ? "Room code copied" : "Copy room code"} onClick={() => { navigator.clipboard.writeText(code); setCopied(true); window.setTimeout(() => setCopied(false), 1400); }} className="flex items-center gap-3 border border-[#465249] px-4 py-3 font-mono text-xl tracking-[.22em] text-[#c6f36a]">{code}{copied ? <Check className="size-4" /> : <Copy className="size-4" />}</button>; }
function Shell({ code, children, onHome }: { code: string; children: React.ReactNode; onHome: () => void }) { return <main className="min-h-dvh bg-[#101211] px-5 py-6 text-[#f2f1e9] sm:px-8"><div className="mx-auto max-w-6xl"><div className="mb-6 flex items-center justify-between gap-3 sm:mb-9"><Link href="/" onClick={(event) => { if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) { event.preventDefault(); onHome(); } }} className="flex items-center gap-2 text-xs font-bold tracking-[.18em] text-[#c6f36a]"><Signal className="size-4" />MYSTERY STAT-DROP</Link><span className="font-mono text-sm text-[#a5aba3]">ROOM {code}</span></div>{children}</div></main>; }
