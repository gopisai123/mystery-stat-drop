import assert from "node:assert/strict";
import test from "node:test";
import { getFrontendOrigins } from "./frontend-origins.js";

test("frontend CORS origin supports an explicit deployment origin", () => {
  assert.deepEqual(getFrontendOrigins("https://frontend.example.test"), [
    "https://frontend.example.test",
  ]);
});

test("frontend CORS origins support comma-separated production and preview domains", () => {
  assert.deepEqual(getFrontendOrigins(" https://game.example , https://preview.example "), [
    "https://game.example",
    "https://preview.example",
  ]);
});

test("frontend CORS origin defaults to localhost for development", () => {
  assert.deepEqual(getFrontendOrigins(undefined), ["http://localhost:3000"]);
  assert.deepEqual(getFrontendOrigins(" , "), ["http://localhost:3000"]);
});
