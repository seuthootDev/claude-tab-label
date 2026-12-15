import { test } from "node:test";
import assert from "node:assert/strict";
import { badge, clean, labelFrom, shorten } from "../src/label.ts";

test("badge is stable per session and varies across sessions", () => {
  assert.deepEqual(badge("abc"), badge("abc"));
  const seen = new Set(Array.from({ length: 50 }, (_, i) => badge(`session-${i}`).emoji));
  assert.ok(seen.size >= 5, `only ${seen.size} badges used`);
});

test("clean strips control characters and collapses whitespace", () => {
  assert.equal(clean("a\x1b]0;evil\x07b\t\n c\x9b"), "a ]0;evil b c");
});

test("clean drops invisible format characters but keeps ZWNJ and ZWJ", () => {
  assert.equal(clean("\u200b\u2060fix\u202e the\u2066 refund\u200b"), "fix the refund");
  assert.equal(clean("fix\u200bthe"), "fixthe");
  assert.equal(clean("👩\u200d💻 deploy"), "👩\u200d💻 deploy");
  assert.equal(clean("می\u200cخواهم"), "می\u200cخواهم");
  assert.equal(clean("\u202efix"), "fix");
  assert.equal(clean("fi\u200bx"), "fix");
});

test("clean keeps emoji tag sequences but drops stray tag characters", () => {
  const england = "\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}";
  assert.equal(clean(`${england} deploy`), `${england} deploy`);
  assert.equal(clean("fix\u{E0068}\u{E0069} the test"), "fix the test");
  assert.equal(clean("\u{1F3F4}\u{E0067}\u{E0062} unterminated"), "\u{1F3F4} unterminated");
});

test("labelFrom ignores a first line of invisible format characters", () => {
  assert.equal(labelFrom("\u200b\u2060\nfix the refund rounding test"), "fix the refund rounding test");
  assert.equal(labelFrom("\u2066\u2069\nfix the refund rounding test"), "fix the refund rounding test");
  assert.equal(labelFrom("\u200b\nfix the refund rounding test", 0), "fix the refund rounding test");
});

test("shorten counts visible characters, not UTF-16 units", () => {
  assert.equal(shorten("🟩🟩🟩🟩", 4), "🟩🟩🟩🟩");
  assert.equal(shorten("🟩🟩🟩🟩🟩", 4), "🟩🟩🟩…");
  assert.equal(shorten("환불 금액 반올림", 5), "환불 금…");
});

for (const [name, grapheme] of [
  ["flag", "🇰🇷"],
  ["family emoji", "👨‍👩‍👧‍👦"],
  ["skin tone", "👍🏽"],
  ["combining accent", "e\u0301"],
  ["decomposed Hangul", "\u1100\u1161"],
]) {
  test(`shorten keeps a ${name} intact`, () => {
    assert.equal(shorten(`ab${grapheme}cd`, 4), `ab${grapheme}…`);
    assert.equal(shorten(`ab${grapheme}c`, 4), `ab${grapheme}c`);
  });
}

test("labelFrom takes the first non-empty line", () => {
  assert.equal(labelFrom("\n\n  fix the refund rounding \nstack trace..."), "fix the refund rounding");
});

test("labelFrom skips short replies and slash commands", () => {
  assert.equal(labelFrom("ㅇㅇ"), null);
  assert.equal(labelFrom("계속해"), null);
  assert.equal(labelFrom("ok"), null);
  assert.equal(labelFrom("/rename payments"), null);
  assert.equal(labelFrom("   "), null);
});

for (const prompt of ["/var/log/app.log what is this", "/etc/hosts check this", "/tmp/", "/etc/nginx/nginx.conf 이 설정 확인해줘"]) {
  test(`labelFrom keeps a path-leading prompt: ${prompt}`, () => {
    assert.equal(labelFrom(prompt, 0), prompt);
  });
}

test("labelFrom uses a path line that follows a skipped placeholder or code fence", () => {
  assert.equal(labelFrom("[Image #1]\n/Users/me/a.log what is this", 0), "/Users/me/a.log what is this");
  assert.equal(labelFrom("```\n/etc/hosts check this", 0), "/etc/hosts check this");
  assert.equal(labelFrom("[Pasted text #1 +3 lines]\n/compact", 0), null);
});

test("labelFrom still ignores slash commands with arguments", () => {
  for (const prompt of ["/compact", "/review 12", "/plugin:cmd arg", "/mcp__srv__prompt", "/review /tmp/log", "/", "/ "]) {
    assert.equal(labelFrom(prompt, 0), null);
  }
});

test("labelFrom honours a custom minimum", () => {
  assert.equal(labelFrom("ok", 0), "ok");
  assert.equal(labelFrom("버그 고쳐", 5), "버그 고쳐");
  assert.equal(labelFrom("버그 고쳐", 6), null);
});

test("labelFrom counts visible characters toward the minimum", () => {
  // macOS can deliver Hangul decomposed (NFD): 계속해 is 3 characters but 8 code points.
  assert.equal(labelFrom("계속해".normalize("NFD")), null);
  assert.equal(labelFrom("👍🏽👍🏽👍🏽"), null);
  assert.equal(labelFrom("🇰🇷🇰🇷🇰🇷"), null);
  assert.equal(labelFrom("환불 금액 반올림".normalize("NFD")), "환불 금액 반올림".normalize("NFD"));
});

test("labelFrom skips bare code fences and paste placeholders", () => {
  assert.equal(labelFrom("```ts\nfix the refund rounding\n```"), "fix the refund rounding");
  assert.equal(labelFrom("```\nexplain this stack trace\n```"), "explain this stack trace");
  assert.equal(labelFrom("[Image #1]\nfix the button alignment"), "fix the button alignment");
  assert.equal(
    labelFrom("[Pasted text #1 +40 lines]\n[Image #2]\nwhy does this test fail"),
    "why does this test fail",
  );
  assert.equal(labelFrom("```ts\n```"), null);
  assert.equal(labelFrom("[Image #1]"), null);
});

test("labelFrom applies minChars to the chosen line, not the whole prompt", () => {
  const longPaste = "error line\n".repeat(20);
  assert.equal(labelFrom(`ok\n${longPaste}`), null);
  assert.equal(labelFrom(`[Image #1]\nok\n${longPaste}`), null);
});
