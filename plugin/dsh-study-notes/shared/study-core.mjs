// src/shared/study-core.mjs
var STUDY_SCHEMA_VERSION = 1;
var STUDY_ORIGINS = ["teacher", "ai"];
function text(value, max = 2e3) {
  if (value === null || value === void 0) return "";
  return String(value).replace(/\r\n/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim().slice(0, max);
}
function list(value) {
  return Array.isArray(value) ? value : [];
}
function dedupe(items, keyOf) {
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  for (const item of items) {
    const key = keyOf(item);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}
function normalizeKeyPoint(row) {
  if (!row || typeof row !== "object") return null;
  const value = text(row.text, 800);
  if (!value) return null;
  const origin = String(row.origin || "").toLowerCase() === "teacher" ? "teacher" : "ai";
  const point = {
    text: value,
    origin,
    source: text(row.source, 160)
  };
  const note = text(row.note, 500);
  if (note) point.note = note;
  return point;
}
function normalizeFormula(row) {
  if (!row || typeof row !== "object") return null;
  const expression = text(row.expression, 1200);
  const name = text(row.name, 160);
  if (!expression && !name) return null;
  const formula = {
    name: name || expression.slice(0, 80),
    expression: expression || name,
    source: text(row.source, 160)
  };
  const note = text(row.note, 500);
  if (note) formula.note = note;
  return formula;
}
function normalizeTerm(row) {
  if (!row || typeof row !== "object") return null;
  const term = text(row.term, 200);
  const definition = text(row.definition, 1e3);
  if (!term || !definition) return null;
  const item = { term, definition, source: text(row.source, 160) };
  const note = text(row.note, 500);
  if (note) item.note = note;
  return item;
}
function normalizePitfall(row) {
  if (!row || typeof row !== "object") return null;
  const value = text(row.text, 800);
  if (!value) return null;
  const item = { text: value, source: text(row.source, 160) };
  const note = text(row.note, 500);
  if (note) item.note = note;
  return item;
}
function emptyStudyResult() {
  return {
    version: STUDY_SCHEMA_VERSION,
    summary: "",
    keyPoints: [],
    formulas: [],
    terms: [],
    pitfalls: [],
    generatedAt: Date.now()
  };
}
function normalizeStudyResult(raw) {
  const obj = raw && typeof raw === "object" ? raw : {};
  const keyPoints = dedupe(
    list(obj.keyPoints).map(normalizeKeyPoint).filter(Boolean),
    (item) => item.text.toLowerCase()
  );
  const formulas = dedupe(
    list(obj.formulas).map(normalizeFormula).filter(Boolean),
    (item) => item.expression.toLowerCase()
  );
  const terms = dedupe(
    list(obj.terms).map(normalizeTerm).filter(Boolean),
    (item) => item.term.toLowerCase()
  );
  const pitfalls = dedupe(
    list(obj.pitfalls).map(normalizePitfall).filter(Boolean),
    (item) => item.text.toLowerCase()
  );
  const result = {
    version: STUDY_SCHEMA_VERSION,
    summary: text(obj.summary, 6e3),
    keyPoints: keyPoints.slice(0, 80),
    formulas: formulas.slice(0, 50),
    terms: terms.slice(0, 80),
    pitfalls: pitfalls.slice(0, 50),
    generatedAt: Number.isFinite(Number(obj.generatedAt)) && Number(obj.generatedAt) > 0 ? Number(obj.generatedAt) : Date.now()
  };
  const model = text(obj.model, 200);
  if (model) result.model = model;
  return result;
}
function countStudyResult(result) {
  const rows = Array.isArray(result?.keyPoints) ? result.keyPoints : [];
  return {
    keyPoints: rows.length,
    teacherPoints: rows.filter((row) => row?.origin === "teacher").length,
    formulas: Array.isArray(result?.formulas) ? result.formulas.length : 0,
    terms: Array.isArray(result?.terms) ? result.terms.length : 0,
    pitfalls: Array.isArray(result?.pitfalls) ? result.pitfalls.length : 0
  };
}
function mergeStudyResults(partials) {
  const rows = list(partials).filter((row) => row && typeof row === "object");
  const merged = {
    version: STUDY_SCHEMA_VERSION,
    summary: rows.map((row) => text(row.summary, 3e3)).filter(Boolean).filter((value, index, all) => all.indexOf(value) === index).join("\n\n").slice(0, 6e3),
    keyPoints: rows.flatMap((row) => list(row.keyPoints)),
    formulas: rows.flatMap((row) => list(row.formulas)),
    terms: rows.flatMap((row) => list(row.terms)),
    pitfalls: rows.flatMap((row) => list(row.pitfalls)),
    generatedAt: Date.now()
  };
  return normalizeStudyResult(merged);
}
function parseJsonLoose(textValue) {
  const raw = String(textValue || "").trim();
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
  }
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) {
    try {
      return JSON.parse(fence[1].trim());
    } catch {
    }
  }
  const m = raw.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    return JSON.parse(m[0]);
  } catch {
  }
  try {
    return JSON.parse(
      m[0].replace(/,\s*([}\]])/g, "$1").replace(/([{,]\s*)([A-Za-z_][A-Za-z0-9_]*)(\s*:)/g, '$1"$2"$3')
    );
  } catch {
    return null;
  }
}
export {
  STUDY_ORIGINS,
  STUDY_SCHEMA_VERSION,
  countStudyResult,
  emptyStudyResult,
  mergeStudyResults,
  normalizeStudyResult,
  parseJsonLoose
};
