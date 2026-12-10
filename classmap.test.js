/* Tests for classmap.js, on made-up data (real exports hold student details and stay out of git).
   Run:  node --test                                                                              */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const RP = require("./classmap.js");

const TIERS = [{ words: 10000, pts: 10 }, { words: 25000, pts: 20 }, { words: 40000, pts: 30 }];
const HEAD = 'Student,"Student ID",Classes,"Words Read","Read Speed (Word/Min)"';

/* build a CSV: spec = [[classesValue, howMany, words], ...] */
function csv(spec) {
  const lines = [HEAD]; let n = 0;
  spec.forEach(([cls, count, words]) => {
    for (let i = 0; i < count; i++) lines.push(`S${++n},${n},"${cls}","${(words || 0).toLocaleString("en-US")}",100`);
  });
  return RP.parseCSV(lines.join("\n"));
}
function pageHTML(groups, map, smallOk) {
  const gen = "/* GEN:START */\nvar SNAPSHOT = \"December 2, 2026\";\nvar WEEK_NOW = 12;\nvar READ_WPM = 100;\nvar GROUPS = {\n" +
    Object.entries(groups).map(([k, t]) => `  ${JSON.stringify(k)}: { total:${t}, reached:{10000:0,25000:0,40000:0}, atZero:${t} }`).join(",\n") +
    "\n};\n/* GEN:END */";
  let cfg = '/* CFG:START */\nvar TERM_START = "2026-09-14";\nvar TERM_END   = "2027-01-31";\nvar TIERS = [\n  {words:10000, pts:10},\n  {words:25000, pts:20},\n  {words:40000, pts:30}\n];\n/* CFG:END */';
  let html = "<script>\n" + cfg + "\n\n" + gen + "\n</script>";
  if (map) html = RP.applyToPage(html, { gen, map: RP.mapBlock({ map, smallOk: smallOk || {} }) });
  return html;
}
const pending = r => r.issues.filter(i => !i.resolved).map(i => i.type + ":" + (i.key || i.cls));

test("classKey tidies spaces and removes exact repeats only", () => {
  assert.equal(RP.classKey(" Econ English 1B,  Econ English 1B"), "Econ English 1B");
  assert.equal(RP.classKey("Junior College Spring 2026, Junior College 2026"), "Junior College Spring 2026, Junior College 2026");
  assert.equal(RP.classKey(""), "(no class listed)");
});

test("readPage round-trips the map, previous counts and settings", () => {
  const page = RP.readPage(pageHTML({ "All classes": 10, A: 10 }, { A: "A", "Demo Class": RP.EXCLUDE }, { A: 3 }));
  assert.deepEqual(page.map, { A: "A", "Demo Class": RP.EXCLUDE });
  assert.deepEqual(page.smallOk, { A: 3 });
  assert.equal(page.prevGroups.A.total, 10);
  assert.equal(page.termStart, "2026-09-14");
  assert.deepEqual(page.tiers, TIERS);
});

test("the Nov 20 bug: a new combined name stops the update until mapped", () => {
  const page = RP.readPage(pageHTML({ "All classes": 80, "Junior College 2026": 75, Nursing: 5 },
                                     { "Junior College 2026": "Junior College 2026", Nursing: "Nursing" }));
  const rows = csv([["Junior College Spring 2026, Junior College 2026", 68], ["Junior College 2026", 7], ["Nursing, Nursing", 5]]);
  let r = RP.analyze(rows, page, TIERS, {});
  assert.equal(r.ready, false);
  assert.deepEqual(pending(r), ["new:Junior College Spring 2026, Junior College 2026"]);
  assert.equal(r.issues[0].suggest, "Junior College 2026");
  assert.equal(r.groups, null, "nothing to publish while a name is unmapped");

  // mapped wrongly -> the count check catches it
  r = RP.analyze(rows, page, TIERS, { map: { "Junior College Spring 2026, Junior College 2026": RP.COHORT_ONLY } });
  assert.deepEqual(pending(r), ["drop:Junior College 2026"]);

  // mapped correctly -> ready, 75 students
  r = RP.analyze(rows, page, TIERS, { map: { "Junior College Spring 2026, Junior College 2026": "Junior College 2026" } });
  assert.equal(r.ready, true);
  assert.equal(r.groups["Junior College 2026"].total, 75);
  assert.equal(r.cohort.total, 80);
});

test("next year: new names are asked about and the old class is reported gone", () => {
  const page = RP.readPage(pageHTML({ "All classes": 75, "Junior College 2026": 75 }, { "Junior College 2026": "Junior College 2026" }));
  const rows = csv([["Junior College 2027", 71]]);
  let r = RP.analyze(rows, page, TIERS, {});
  assert.deepEqual(pending(r), ["new:Junior College 2027"]);
  const state = { map: { "Junior College 2027": "Junior College 2027" }, confirmed: {} };
  r = RP.analyze(rows, page, TIERS, state);
  assert.deepEqual(pending(r).sort(), ["gone:Junior College 2026"]);
  state.confirmed["gone:Junior College 2026"] = true;
  r = RP.analyze(rows, page, TIERS, state);
  assert.equal(r.ready, true);
  assert.deepEqual(r.map, { "Junior College 2027": "Junior College 2027" }, "old key dropped once its class is gone");
});

test("format flip-flop: a known name missing from one export stays in the map", () => {
  const map = { JC: "JC", "JC Spring, JC": "JC" };
  const page = RP.readPage(pageHTML({ "All classes": 10, JC: 10 }, map));
  const r = RP.analyze(csv([["JC", 10]]), page, TIERS, {});
  assert.equal(r.ready, true);
  assert.deepEqual(r.map, map);
});

test("small classes need a one-time approval, kept until the class shrinks further", () => {
  const page = RP.readPage(pageHTML({ "All classes": 13, Big: 10 }, { Big: "Big" }));
  const rows = csv([["Big", 10], ["Tiny", 3]]);
  let r = RP.analyze(rows, page, TIERS, { map: { Tiny: "Tiny" } });
  assert.deepEqual(pending(r), ["small:Tiny"]);
  r = RP.analyze(rows, page, TIERS, { map: { Tiny: "Tiny" }, smallOk: { Tiny: 3 } });
  assert.equal(r.ready, true);
  assert.deepEqual(r.smallOk, { Tiny: 3 });

  const next = RP.readPage(pageHTML({ "All classes": 13, Big: 10, Tiny: 3 }, r.map, r.smallOk));
  assert.equal(RP.analyze(rows, next, TIERS, {}).ready, true, "approved size: not asked again");
  assert.deepEqual(pending(RP.analyze(csv([["Big", 10], ["Tiny", 2]]), next, TIERS, {})), ["drop:Tiny", "small:Tiny"],
                   "shrinking below the approved size asks again (and 3 -> 2 is also a sharp drop)");
});

test("excluded rows leave the cohort; cohort-only rows stay in it without a class line", () => {
  const page = RP.readPage(pageHTML({ "All classes": 12, A: 10 }, { A: "A", "Demo Class": RP.EXCLUDE, "A, B": RP.COHORT_ONLY }));
  const r = RP.analyze(csv([["A", 10, 12000], ["Demo Class", 1, 50000], ["A, B", 2]]), page, TIERS, {});
  assert.equal(r.ready, true);
  assert.equal(r.cohort.total, 12);
  assert.equal(r.excluded, 1);
  assert.deepEqual(Object.keys(r.groups), ["All classes", "A"]);
  assert.equal(r.groups.A.reached[10000], 10);
});

test("applyToPage adds the MAP block once and replaces it after", () => {
  const html = pageHTML({ "All classes": 1, A: 1 });
  const page = RP.readPage(html);
  const r = RP.analyze(csv([["A", 5]]), page, TIERS, { map: { A: "A" } });
  const blocks = { gen: RP.genBlock(r, TIERS, "December 10, 2026", 13), map: RP.mapBlock(r) };
  const once = RP.applyToPage(html, blocks), twice = RP.applyToPage(once, blocks);
  assert.equal(once, twice);
  assert.equal((once.match(/MAP:START/g) || []).length, 1);
  assert.match(once, /"A": \{ total:5, reached:\{10000:0,25000:0,40000:0\}, atZero:5 \}/);
});
