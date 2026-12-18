// src/shared/highlight.mjs
var TRAIL_PUNCT = /[。．，,；;、：:！!？?）)]+$/;
function normalizeHighlights(text) {
  return String(text || "").split("\n").map(fixLine).join("\n");
}
function fixLine(line) {
  const hasEmoji = line.includes("\u{1F7E1}\uFE0F");
  const eqCount = (line.match(/==/g) || []).length;
  if (!hasEmoji && eqCount === 0) return line;
  if (!hasEmoji) {
    return line.replace(/==([^=\n]+)==/g, (match, inner) => "==\u{1F7E1}\uFE0F" + inner + "==");
  }
  const emojiIdx = line.indexOf("\u{1F7E1}\uFE0F");
  if (eqCount >= 2) {
    return line.replace(/==([^=\n]*)🟡️([^=\n]*)==/g, (match, before, after) => "==\u{1F7E1}\uFE0F" + before + after + "==");
  }
  if (eqCount === 1) {
    if (line.slice(Math.max(0, emojiIdx - 2), emojiIdx) === "==") {
      const body = line.slice(emojiIdx);
      const trimmed = body.replace(TRAIL_PUNCT, "");
      const suffix = body.slice(trimmed.length);
      return line.slice(0, emojiIdx) + trimmed + "==" + suffix;
    }
    const eqIdx = line.indexOf("==");
    if (eqIdx > emojiIdx) {
      const before = line.slice(0, emojiIdx);
      const body = line.slice(emojiIdx, eqIdx);
      const suffix = line.slice(eqIdx + 2);
      return before + "==" + body + "==" + suffix;
    }
    return line;
  }
  if (eqCount === 0) {
    const body = line.slice(emojiIdx);
    const trimmed = body.replace(TRAIL_PUNCT, "");
    const suffix = body.slice(trimmed.length);
    return line.slice(0, emojiIdx) + "==" + trimmed + "==" + suffix;
  }
  return line;
}
export {
  normalizeHighlights
};
