#!/usr/bin/env node
/*
 * Refresh reading-progress.html from an Xreading export, from the command line.
 * Same logic and checks as admin.html: both use classmap.js.
 *
 * USAGE
 *   node update-reading-progress.js "Class Reading Data.csv"
 *   node update-reading-progress.js export.csv --date 2026-12-10
 *   node update-reading-progress.js export.csv --check      # review only, never writes
 *
 * In a terminal it asks you about anything new or odd (new class names,
 * a class that vanished or shrank sharply, a very small class) before writing.
 * Run without a terminal (automation, or --check), it never decides for you:
 * it lists what needs a person and exits with status 1 without writing.
 *
 * Term dates and tiers are read from the page itself (edit them in admin.html).
 */
"use strict";
const fs = require("fs");
const path = require("path");
const readline = require("readline/promises");
const RP = require("./classmap.js");

function parseArgs(argv) {
  const a = { html: path.join(__dirname, "reading-progress.html"), date: RP.isoToday(), check: false, csv: null };
  for (let i = 0; i < argv.length; i++) {
    const v = argv[i];
    if (v === "--html") a.html = argv[++i];
    else if (v === "--date") a.date = argv[++i];
    else if (v === "--check") a.check = true;
    else if (v === "-h" || v === "--help") { a.help = true; }
    else if (!a.csv) a.csv = v;
    else throw new Error("unexpected argument: " + v);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a.date)) throw new Error("--date must look like 2026-12-10");
  return a;
}

async function resolveIssue(rl, issue, choices, state) {
  console.log("\n  " + RP.describe(issue));
  if (issue.type === "new") {
    const opts = choices.concat([RP.COHORT_ONLY, RP.EXCLUDE, "New class name…"]);
    opts.forEach((o, i) => console.log(`    ${i + 1}. ${o}${o === issue.suggest ? "   <- suggested" : ""}`));
    for (;;) {
      const ans = (await rl.question("    Choose a number (blank = stop without writing): ")).trim();
      if (!ans) return false;
      const n = parseInt(ans, 10);
      if (n >= 1 && n <= opts.length) {
        let target = opts[n - 1];
        if (n === opts.length) {
          target = (await rl.question("    New class name exactly as it should appear on the page: ")).trim();
          if (!target) continue;
        }
        state.map[issue.key] = target;
        return true;
      }
    }
  }
  const verb = issue.type === "small" ? "Show this small class anyway" : "Confirm this is expected";
  const ans = (await rl.question(`    ${verb}? [y/N] `)).trim().toLowerCase();
  if (ans !== "y" && ans !== "yes") return false;
  if (issue.type === "small") state.smallOk[issue.cls] = issue.now;
  else state.confirmed[issue.id] = true;
  return true;
}

function report(res, page, tiers, snapshot, week) {
  const co = res.cohort;
  console.log(`\nSnapshot ${snapshot} · week ${week} · ${co.total} students` +
              (res.excluded ? ` (${res.excluded} excluded rows)` : ""));
  tiers.forEach(t => console.log(`  >= ${t.words.toLocaleString("en-US").padStart(6)}: ${String(co.reached[t.words]).padStart(3)} students`));
  console.log(`  on zero : ${String(co.atZero).padStart(3)}   ·   cohort read speed ${res.wpm} wpm`);
  console.log(`\n  Class                          last  now    (last = ${page.prevSnapshot || "none"})`);
  Object.keys(res.groups).forEach(c => {
    const p = res.prev[c] ? String(res.prev[c].total) : "new";
    console.log(`  ${c.padEnd(30)} ${p.padStart(4)} ${String(res.groups[c].total).padStart(4)}`);
  });
  const kept = res.missing.filter(m => m.kept), dropped = res.missing.filter(m => !m.kept);
  if (kept.length) {
    console.log("\n  Not in this export (kept in the map, in case Xreading lists them again):");
    kept.forEach(m => console.log(`    "${m.key}" -> ${m.target}`));
  }
  if (dropped.length) {
    console.log("\n  Removed from the map (their class is no longer on the page):");
    dropped.forEach(m => console.log(`    "${m.key}" -> ${m.target}`));
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.csv) {
    console.log(fs.readFileSync(__filename, "utf8").split("\n").slice(2, 16).map(l => l.replace(/^ \*\s?/, "")).join("\n"));
    process.exit(args.help ? 0 : 2);
  }
  const html = fs.readFileSync(args.html, "utf8");
  const page = RP.readPage(html);
  const rows = RP.parseCSV(fs.readFileSync(args.csv, "utf8"));
  const tiers = page.tiers;
  const interactive = !args.check && process.stdin.isTTY && process.stdout.isTTY;
  const state = { map: {}, smallOk: {}, confirmed: {} };
  let rl = null;

  let res;
  for (;;) {
    res = RP.analyze(rows, page, tiers, state);
    const pending = res.issues.filter(i => !i.resolved);
    if (!pending.length) break;
    console.log(`\n${pending.length} item${pending.length === 1 ? "" : "s"} need${pending.length === 1 ? "s" : ""} a person to check:`);
    if (!interactive) {
      pending.forEach(i => console.log("  - " + RP.describe(i)));
      console.log("\nNothing was written. Resolve these in admin.html, or run this command in a terminal.");
      process.exit(1);
    }
    rl = rl || readline.createInterface({ input: process.stdin, output: process.stdout });
    const choices = RP.classChoices(page, state);
    for (const issue of pending) {
      if (!(await resolveIssue(rl, issue, choices, state))) {
        rl.close();
        console.log("\nStopped. Nothing was written.");
        process.exit(1);
      }
    }
  }
  if (rl) rl.close();

  const snapshot = RP.snapshotLabel(args.date);
  const week = RP.weekNumber(page.termStart, args.date);
  report(res, page, tiers, snapshot, week);
  if (args.check) { console.log("\n--check: all clear, nothing written."); return; }

  const updated = RP.applyToPage(html, { gen: RP.genBlock(res, tiers, snapshot, week), map: RP.mapBlock(res) });
  fs.writeFileSync(args.html, updated, "utf8");
  console.log(`\nUpdated ${args.html}`);
}

main().catch(e => { console.error("error: " + e.message); process.exit(2); });
