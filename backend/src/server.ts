import { createServer } from "node:http";
import cors from "cors";
import express from "express";
import { Server } from "socket.io";
import { getFrontendOrigins } from "./config/frontend-origins.js";
import { registerSockets } from "./sockets/socket-handler.js";

const app = express();
const frontendOrigins = getFrontendOrigins();
app.use(cors({ origin: frontendOrigins }));
app.get("/health", (_request, response) => response.json({ ok: true }));
const httpServer = createServer(app);
const io = new Server(httpServer, { cors: { origin: frontendOrigins, methods: ["GET", "POST"] } });
registerSockets(io);
const port = Number(process.env.PORT ?? 4000);
httpServer.listen(port, () => console.log(`Mystery Stat-Drop server listening on ${port}`));
