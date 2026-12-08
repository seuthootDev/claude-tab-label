import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runInit, runUninstall, recoverOriginal, posixQuote } from "../src/commands/init.ts";
import { realDeps } from "../src/deps.ts";
import { claudeSettingsPath, sessionsDir, stateDir } from "../src/paths.ts";
import { saveState } from "../src/state.ts";
import { fakeDeps } from "./helpers.ts";

const SETTINGS = "/home/test/.claude/settings.json";
const SELF = "/pkg/dist/cli.js";
const BASE = 'node "/home/test/.claude-tab-label/bin/cli.mjs"';
const read = (d: ReturnType<typeof fakeDeps>) => JSON.parse(d.readFile(SETTINGS)!);

test("fresh install sets our status line and both hooks", () => {
  const d = fakeDeps({ files: { [SELF]: "code" } });
  runInit(d, SELF);
  const s = read(d);
  assert.deepEqual(s.statusLine, { type: "command", command: `${BASE} statusline` });
  for (const ev of ["UserPromptSubmit", "SessionStart"]) {
    assert.deepEqual(s.hooks[ev], [{ hooks: [{ type: "command", command: `${BASE} hook` }] }]);
  }
  assert.equal(d.readFile("/home/test/.claude-tab-label/bin/cli.mjs"), "code");
});

test("an existing status line is wrapped and existing hooks are kept", () => {
  const orig = "node \"/x/gh-guard.mjs\" statusline --after 'bash ~/s.sh'";
  const other = { hooks: [{ type: "command", command: "echo hi" }] };
  const d = fakeDeps({
    files: {
      [SELF]: "code",
      [SETTINGS]: JSON.stringify({ statusLine: { type: "command", command: orig, padding: 0 }, hooks: { UserPromptSubmit: [other] } }),
    },
  });
  const msg = runInit(d, SELF);
  assert.match(msg, /backup: .*settings\.json\.bak-/);
  const s = read(d);
  assert.deepEqual(s.statusLine, { type: "command", command: `${BASE} statusline --after ${posixQuote(orig)}`, padding: 0 });
  assert.equal(s.hooks.UserPromptSubmit.length, 2);
  assert.deepEqual(s.hooks.UserPromptSubmit[0], other);
});

test("init is idempotent", () => {
  const d = fakeDeps({ files: { [SELF]: "code", [SETTINGS]: JSON.stringify({ statusLine: { type: "command", command: "x" } }) } });
  runInit(d, SELF);
  const once = d.readFile(SETTINGS);
  assert.match(runInit(d, SELF), /unchanged/);
  assert.equal(d.readFile(SETTINGS), once);
});

test("when another tool already wraps us, the status line is left alone", () => {
  const nested = `node "/x/gh-guard.mjs" statusline --after '${BASE} statusline'`;
  const d = fakeDeps({ files: { [SELF]: "code", [SETTINGS]: JSON.stringify({ statusLine: { type: "command", command: nested } }) } });
  runInit(d, SELF);
  assert.equal(read(d).statusLine.command, nested);
});

test("uninstall restores the original status line and removes our hooks", () => {
  const other = { hooks: [{ type: "command", command: "echo hi" }] };
  const d = fakeDeps({
    files: { [SELF]: "code", [SETTINGS]: JSON.stringify({ statusLine: { type: "command", command: "my 'quoted' line" }, hooks: { UserPromptSubmit: [other] } }) },
  });
  runInit(d, SELF);
  saveState(d, "saved-session", { label: "synthetic prompt line" });
  const msg = runUninstall(d);
  const s = read(d);
  assert.equal(s.statusLine.command, "my 'quoted' line");
  assert.deepEqual(s.hooks, { UserPromptSubmit: [other] });
  assert.match(msg, /removed: /);
  assert.equal(d.readFile("/home/test/.claude-tab-label/bin/cli.mjs"), null);
  assert.equal(d.readFile(path.join(sessionsDir(d), "saved-session.json")), null);
  assert.ok(msg.includes(`removed: ${sessionsDir(d)}`));
});

test("uninstall of a fresh install removes everything we added", () => {
  const d = fakeDeps({ files: { [SELF]: "code", [SETTINGS]: "{}" } });
  runInit(d, SELF);
  runUninstall(d);
  assert.deepEqual(read(d), {});
});

test("uninstall keeps the bin when another tool wraps us", () => {
  const nested = `node "/x/gh-guard.mjs" statusline --after '${BASE} statusline'`;
  const d = fakeDeps({ files: { [SELF]: "code", [SETTINGS]: JSON.stringify({ statusLine: { type: "command", command: nested } }) } });
  runInit(d, SELF);
  saveState(d, "saved-session", { label: "synthetic prompt line" });
  const msg = runUninstall(d);
  assert.match(msg, /kept: /);
  assert.equal(read(d).statusLine.command, nested);
  assert.equal(d.readFile("/home/test/.claude-tab-label/bin/cli.mjs"), "code");
  assert.equal(d.readFile(path.join(sessionsDir(d), "saved-session.json")), null);
  assert.ok(msg.includes(`removed: ${sessionsDir(d)}`));
});

test("uninstall removes stored labels even without a settings file", () => {
  const d = fakeDeps({ files: { [SELF]: "code" } });
  runInit(d, SELF);
  saveState(d, "saved-session", { label: "synthetic prompt line" });
  d.remove(SETTINGS);
  const msg = runUninstall(d);
  assert.equal(d.readFile(path.join(sessionsDir(d), "saved-session.json")), null);
  assert.equal(d.readFile("/home/test/.claude-tab-label/bin/cli.mjs"), null);
  assert.ok(msg.includes(`removed: ${sessionsDir(d)}`));
});

for (const mode of ["normal", "missing-settings", "wrapped", "unrelated-file"] as const) {
  test(`uninstall cleans stored labels on disk: ${mode}`, (t) => {
    // Use a synthetic home so filesystem cleanup never touches real settings.
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "claude-tab-label-test-"));
    t.after(() => fs.rmSync(home, { recursive: true, force: true }));
    const d = { ...realDeps(), home, env: {} };
    const self = path.join(home, "synthetic-cli.js");
    fs.writeFileSync(self, "synthetic installed code");
    runInit(d, self);
    saveState(d, "saved-session", { label: "synthetic prompt line" });
    const settings = claudeSettingsPath(d);
    const bin = path.join(stateDir(d), "bin", "cli.mjs");
    const unrelated = path.join(stateDir(d), "notes", "keep.txt");
    let nested = "";
    if (mode === "missing-settings") d.remove(settings);
    if (mode === "wrapped") {
      const s = JSON.parse(d.readFile(settings)!);
      nested = `other-tool --after ${posixQuote(s.statusLine.command)}`;
      s.statusLine.command = nested;
      d.writeFile(settings, JSON.stringify(s));
    }
    if (mode === "unrelated-file") d.writeFile(unrelated, "keep this file");

    const msg = runUninstall(d);

    assert.equal(fs.existsSync(sessionsDir(d)), false);
    assert.ok(msg.includes(`removed: ${sessionsDir(d)}`));
    if (mode === "wrapped") {
      assert.equal(d.readFile(bin), "synthetic installed code");
      assert.equal(JSON.parse(d.readFile(settings)!).statusLine.command, nested);
    } else {
      assert.equal(fs.existsSync(bin), false);
    }
    if (mode === "unrelated-file") assert.equal(d.readFile(unrelated), "keep this file");
    assert.equal(fs.existsSync(stateDir(d)), mode === "wrapped" || mode === "unrelated-file");
    assert.ok(!msg.includes("synthetic prompt line"));
  });
}

test("uninstall leaves stored labels untouched when settings are invalid", () => {
  const d = fakeDeps({ files: { [SELF]: "code", [SETTINGS]: "{ nope" } });
  saveState(d, "saved-session", { label: "synthetic prompt line" });
  assert.match(runUninstall(d), /^error: /);
  assert.equal(d.readFile(SETTINGS), "{ nope");
  assert.equal(d.readFile(path.join(sessionsDir(d), "saved-session.json")), JSON.stringify({ label: "synthetic prompt line" }));
});

test("invalid settings are left untouched", () => {
  const d = fakeDeps({ files: { [SELF]: "code", [SETTINGS]: "{ nope" } });
  assert.match(runInit(d, SELF), /^error: /);
  assert.equal(d.readFile(SETTINGS), "{ nope");
});

test("recoverOriginal", () => {
  assert.equal(recoverOriginal(""), null);
  assert.equal(recoverOriginal(` --after ${posixQuote("a 'b' c")}`), "a 'b' c");
  assert.equal(recoverOriginal(" --after unquoted"), undefined);
  assert.equal(recoverOriginal(" --weird"), undefined);
});
