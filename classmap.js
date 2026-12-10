/* classmap.js — the ONE copy of the snapshot logic.
 *
 * Used by both front ends:
 *   - admin.html                  (browser, loads this with <script src="classmap.js">)
 *   - update-reading-progress.js  (Node, for the command line / automation)
 * Change behaviour here, never in a front end, so the two cannot drift apart.
 *
 * How classes are handled
 *   Every distinct value of the export's "Classes" column (whitespace tidied,
 *   repeated names removed) is a KEY. Each key must be mapped, by a person, to
 *   a class line on the page, to "(cohort only)" or to "(exclude)". The map is
 *   saved inside reading-progress.html (MAP block), so it persists between
 *   updates and every change shows up in git. Nothing is guessed: a key the
 *   map has never seen stops the update until someone maps it.
 *
 *   Once every key is mapped, the counts are compared with the previous
 *   snapshot on the page. A class that vanishes, a sharp drop, or a class line
 *   smaller than MIN_GROUP also needs a person to confirm before publishing.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.ReadingProgress = api;
})(this, function () {
  "use strict";

  var EXCLUDE = "(exclude)";          // rows dropped entirely (test / instructor accounts)
  var COHORT_ONLY = "(cohort only)";  // counted in "All classes" but no class line of their own
  var ALL = "All classes";
  var MIN_GROUP = 4;                  // class lines smaller than this need a one-time approval
  var DROP_RATIO = 0.8;               // a class falling below 80% of last snapshot needs confirming
  var NO_CLASS = "(no class listed)";
  var MONTHS = ["January","February","March","April","May","June","July",
                "August","September","October","November","December"];

  /* ---------- CSV ---------- */

  /* minimal RFC-4180 parser (quoted commas, "" escapes); returns row objects */
  function parseCSV(text) {
    text = String(text).replace(/^﻿/, "");
    var rows = [], row = [], field = "", q = false, c;
    for (var i = 0; i < text.length; i++) {
      c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
        else field += c;
      } else if (c === '"') q = true;
      else if (c === ",") { row.push(field); field = ""; }
      else if (c === "\n") { row.push(field); rows.push(row); row = []; field = ""; }
      else if (c !== "\r") field += c;
    }
    if (field.length || row.length) { row.push(field); rows.push(row); }
    if (!rows.length) throw new Error("The CSV is empty.");
    var head = rows[0].map(function (h) { return h.trim(); });
    ["Classes", "Words Read"].forEach(function (col) {
      if (head.indexOf(col) < 0) throw new Error('No "' + col + '" column found. Is this the Xreading class export?');
    });
    return rows.slice(1)
      .filter(function (r) { return r.some(function (x) { return x.trim() !== ""; }); })
      .map(function (r) {
        var o = {}; head.forEach(function (h, j) { o[h] = r[j] !== undefined ? r[j] : ""; }); return o;
      });
  }

  function num(v) { var n = parseInt(String(v).replace(/[^0-9]/g, ""), 10); return isNaN(n) ? 0 : n; }
  function flt(v) { var n = parseFloat(String(v).replace(/[^0-9.]/g, "")); return isNaN(n) ? 0 : n; }

  /* The map key for one row's Classes value: names tidied, exact repeats
     removed ("Nursing English 1, Nursing English 1" -> "Nursing English 1").
     Different names stay, in export order, for a person to decide. */
  function classKey(raw) {
    var seen = {}, labels = [];
    String(raw || "").split(",").forEach(function (part) {
      var label = part.trim().replace(/\s+/g, " "), k = label.toLowerCase();
      if (label && !seen[k]) { seen[k] = true; labels.push(label); }
    });
    return labels.length ? labels.join(", ") : NO_CLASS;
  }

  /* ---------- reading the current page ---------- */

  function grab(html, re) { var m = html.match(re); return m ? m[1] : null; }
  /* the page writes small JS literals with bare keys ({ total:7, reached:{10000:0} }) */
  function looseJSON(s) {
    return JSON.parse(s.replace(/([{,]\s*)([A-Za-z_$][\w$]*|\d+)\s*:/g, '$1"$2":'));
  }

  function readPage(html) {
    if (!/\/\* GEN:START \*\/[\s\S]*?\/\* GEN:END \*\//.test(html))
      throw new Error("That file has no GEN:START / GEN:END block. Is it reading-progress.html?");
    var tiersSrc = grab(html, /var TIERS = (\[[\s\S]*?\]);/);
    var groupsSrc = grab(html, /var GROUPS = (\{[\s\S]*?\n\});/);
    var mapSrc = grab(html, /\/\* MAP:START \*\/([\s\S]*?)\/\* MAP:END \*\//);
    var page = {
      termStart: grab(html, /var TERM_START = "([^"]*)"/),
      termEnd: grab(html, /var TERM_END\s*= "([^"]*)"/),
      tiers: tiersSrc ? looseJSON(tiersSrc) : [],
      prevSnapshot: grab(html, /var SNAPSHOT = "([^"]*)"/),
      prevGroups: groupsSrc ? looseJSON(groupsSrc) : {},
      hasMap: mapSrc !== null,
      map: {},
      smallOk: {}
    };
    if (mapSrc !== null) {
      var m = grab(mapSrc, /var CLASS_MAP = (\{[\s\S]*?\});/);
      var s = grab(mapSrc, /var SMALL_OK = (\{[\s\S]*?\});/);
      page.map = m ? JSON.parse(m) : {};
      page.smallOk = s ? JSON.parse(s) : {};
    }
    return page;
  }

  /* ---------- the review ---------- */

  /* A hint shown next to a new key. Never applied without a person choosing it. */
  function suggest(key, map, prevGroups) {
    var found = {};
    key.split(", ").forEach(function (label) {
      if (map[label] !== undefined) found[map[label]] = true;
      else if (prevGroups && prevGroups[label] && label !== ALL) found[label] = true;
    });
    var t = Object.keys(found);
    return t.length === 1 ? t[0] : null;
  }

  function statsFor(rows, tiers) {
    var reached = {}, atZero = 0;
    tiers.forEach(function (t) { reached[t.words] = 0; });
    rows.forEach(function (r) {
      var w = num(r["Words Read"]);
      if (w === 0) atZero++;
      tiers.forEach(function (t) { if (w >= t.words) reached[t.words]++; });
    });
    return { total: rows.length, reached: reached, atZero: atZero };
  }

  /* Class names a reviewer can map to: classes on the page now plus any already in the map. */
  function classChoices(page, state) {
    var set = {};
    Object.keys(page.prevGroups || {}).forEach(function (c) { if (c !== ALL) set[c] = true; });
    [page.map, (state && state.map) || {}].forEach(function (m) {
      Object.keys(m).forEach(function (k) { var v = m[k]; if (v !== EXCLUDE && v !== COHORT_ONLY) set[v] = true; });
    });
    return Object.keys(set).sort();
  }

  /* rows: from parseCSV. page: from readPage. tiers: [{words,pts}].
     state: decisions made in this session —
       { map: {key: target}, smallOk: {cls: size}, confirmed: {issueId: true} }
     Returns everything a front end needs; `ready` is true only when every
     issue is resolved, and only then are groups/blocks safe to publish. */
  function analyze(rows, page, tiers, state) {
    state = state || {};
    var map = Object.assign({}, page.map, state.map || {});
    var smallOk = Object.assign({}, page.smallOk, state.smallOk || {});
    var confirmed = state.confirmed || {};
    var prev = page.prevGroups || {};

    var counts = {};
    rows.forEach(function (r) { var k = classKey(r.Classes); counts[k] = (counts[k] || 0) + 1; });
    var keys = Object.keys(counts).sort();

    var issues = [];
    keys.forEach(function (k) {
      if (page.map[k] === undefined) {
        issues.push({ id: "new:" + k, type: "new", key: k, count: counts[k],
                      suggest: suggest(k, page.map, prev),
                      resolved: map[k] !== undefined, target: map[k] });
      }
    });
    var known = keys.filter(function (k) { return page.map[k] !== undefined; })
                    .map(function (k) { return { key: k, count: counts[k], target: map[k] }; });
    var missing = Object.keys(page.map).filter(function (k) { return counts[k] === undefined; })
                    .map(function (k) { return { key: k, target: page.map[k] }; });

    var out = { keys: keys, counts: counts, known: known, missing: missing, issues: issues,
                namesDone: issues.every(function (i) { return i.resolved; }),
                groups: null, cohort: null, wpm: null, excluded: 0, ready: false };
    if (!out.namesDone) return out;

    var kept = rows.filter(function (r) { return map[classKey(r.Classes)] !== EXCLUDE; });
    out.excluded = rows.length - kept.length;
    var byClass = {};
    kept.forEach(function (r) {
      var t = map[classKey(r.Classes)];
      if (t !== COHORT_ONLY) (byClass[t] = byClass[t] || []).push(r);
    });
    var groups = {}; groups[ALL] = statsFor(kept, tiers);
    Object.keys(byClass).sort().forEach(function (c) { groups[c] = statsFor(byClass[c], tiers); });

    Object.keys(prev).forEach(function (c) {
      if (c !== ALL && !groups[c]) {
        var id = "gone:" + c;
        issues.push({ id: id, type: "gone", cls: c, was: prev[c].total, resolved: !!confirmed[id] });
      }
    });
    Object.keys(groups).forEach(function (c) {
      var p = prev[c], n = groups[c].total;
      if (p && n < p.total * DROP_RATIO) {
        var id = "drop:" + c + ":" + n;
        issues.push({ id: id, type: "drop", cls: c, was: p.total, now: n, resolved: !!confirmed[id] });
      }
      if (c !== ALL && n < MIN_GROUP && !(page.smallOk[c] !== undefined && n >= page.smallOk[c])) {
        issues.push({ id: "small:" + c, type: "small", cls: c, now: n,
                      resolved: smallOk[c] !== undefined && n >= smallOk[c] });
      }
    });

    var speeds = kept.map(function (r) { return num(r["Words Read"]) > 0 ? flt(r["Read Speed (Word/Min)"]) : 0; })
                     .filter(function (s) { return s > 0; });
    out.wpm = speeds.length ? Math.round(speeds.reduce(function (a, b) { return a + b; }, 0) / speeds.length) : 95;
    out.groups = groups;
    out.cohort = groups[ALL];
    out.prev = prev;
    /* The map saved with the page. Keys missing from this export are kept
       (Xreading flips between formats week to week, and re-asking about a
       known name every other week would train people to click through), and
       dropped only once their class is no longer on the page. git keeps the history. */
    out.map = {}; keys.forEach(function (k) { out.map[k] = map[k]; });
    missing.forEach(function (m) {
      m.kept = m.target === EXCLUDE || m.target === COHORT_ONLY || !!groups[m.target];
      if (m.kept) out.map[m.key] = m.target;
    });
    out.smallOk = {};
    Object.keys(smallOk).forEach(function (c) { if (groups[c] && groups[c].total < MIN_GROUP) out.smallOk[c] = smallOk[c]; });
    out.ready = issues.every(function (i) { return i.resolved; });
    return out;
  }

  /* ---------- writing the page ---------- */

  function isoToday() {
    var t = new Date(), p = function (n) { return String(n).padStart(2, "0"); };
    return t.getFullYear() + "-" + p(t.getMonth() + 1) + "-" + p(t.getDate());
  }
  function snapshotLabel(iso) {
    var d = new Date(iso + "T00:00:00");
    return isNaN(d) ? "" : MONTHS[d.getMonth()] + " " + d.getDate() + ", " + d.getFullYear();
  }
  function weekNumber(termStart, iso) {
    var s = new Date(termStart + "T00:00:00"), d = new Date(iso + "T00:00:00");
    if (isNaN(s) || isNaN(d)) return 1;
    return Math.max(1, Math.floor((d - s) / (7 * 864e5)) + 1);
  }

  function genBlock(res, tiers, snapshot, week) {
    var lines = Object.keys(res.groups).map(function (k) {
      var g = res.groups[k];
      var pairs = tiers.map(function (t) { return t.words + ":" + g.reached[t.words]; }).join(",");
      return "  " + JSON.stringify(k) + ": { total:" + g.total + ", reached:{" + pairs + "}, atZero:" + g.atZero + " }";
    }).join(",\n");
    return "/* GEN:START */\n" +
      'var SNAPSHOT = "' + snapshot + '";   // date of the export\n' +
      "var WEEK_NOW = " + week + ";                // weeks elapsed\n" +
      "var READ_WPM = " + res.wpm + ";               // cohort avg read speed (words/min)\n" +
      "var GROUPS = {\n" + lines + "\n};\n" +
      "/* GEN:END */";
  }

  function jsonLines(obj) {
    var ks = Object.keys(obj).sort();
    if (!ks.length) return "{}";
    return "{\n" + ks.map(function (k) { return "  " + JSON.stringify(k) + ": " + JSON.stringify(obj[k]); }).join(",\n") + "\n}";
  }
  function mapBlock(res) {
    return "/* MAP:START */\n" +
      "var CLASS_MAP = " + jsonLines(res.map) + ";\n" +
      "var SMALL_OK = " + jsonLines(res.smallOk) + ";\n" +
      "/* MAP:END */";
  }

  function cfgBlock(termStart, termEnd, tiers) {
    var lines = tiers.map(function (t) { return "  {words:" + t.words + ", pts:" + t.pts + "}"; }).join(",\n");
    return "/* CFG:START */\n" +
      'var TERM_START = "' + termStart + '";   // first day of the term\n' +
      'var TERM_END   = "' + termEnd + '";   // last day of the term (holiday weeks included)\n' +
      "var TIERS = [\n" + lines + "\n];\n" +
      "/* CFG:END */";
  }

  var MAP_HEADER = "/* ===== Class name map: Xreading \"Classes\" value -> class line. " +
                   "Reviewed in admin.html or update-reading-progress.js; do not hand-edit ===== */\n";

  /* Splice new blocks into the page. cfg is optional (admin.html sends it; the CLI keeps the page's). */
  function applyToPage(html, blocks) {
    if (blocks.cfg) html = html.replace(/\/\* CFG:START \*\/[\s\S]*?\/\* CFG:END \*\//, function () { return blocks.cfg; });
    if (/\/\* MAP:START \*\/[\s\S]*?\/\* MAP:END \*\//.test(html)) {
      html = html.replace(/\/\* MAP:START \*\/[\s\S]*?\/\* MAP:END \*\//, function () { return blocks.map; });
    } else if (/\/\* CFG:END \*\//.test(html)) {
      html = html.replace("/* CFG:END */", function () { return "/* CFG:END */\n\n" + MAP_HEADER + blocks.map; });
    } else {
      html = html.replace("/* GEN:START */", function () { return MAP_HEADER + blocks.map + "\n\n/* GEN:START */"; });
    }
    return html.replace(/\/\* GEN:START \*\/[\s\S]*?\/\* GEN:END \*\//, function () { return blocks.gen; });
  }

  /* one-line description of an issue, shared wording for both front ends */
  function describe(i) {
    switch (i.type) {
      case "new":   return "NEW class value \"" + i.key + "\" (" + i.count + " students): choose where it goes" +
                           (i.suggest ? " (suggestion: " + i.suggest + ")" : "");
      case "gone":  return "GONE: \"" + i.cls + "\" had " + i.was + " students last snapshot and has none now";
      case "drop":  return "DROP: \"" + i.cls + "\" " + i.was + " -> " + i.now + " students";
      case "small": return "SMALL: \"" + i.cls + "\" would show only " + i.now + " student" + (i.now === 1 ? "" : "s") +
                           " (minimum " + MIN_GROUP + ")";
    }
    return i.id;
  }

  return {
    EXCLUDE: EXCLUDE, COHORT_ONLY: COHORT_ONLY, ALL: ALL, MIN_GROUP: MIN_GROUP, DROP_RATIO: DROP_RATIO,
    parseCSV: parseCSV, classKey: classKey, readPage: readPage, analyze: analyze, classChoices: classChoices,
    isoToday: isoToday, snapshotLabel: snapshotLabel, weekNumber: weekNumber,
    genBlock: genBlock, mapBlock: mapBlock, cfgBlock: cfgBlock, applyToPage: applyToPage, describe: describe
  };
});
