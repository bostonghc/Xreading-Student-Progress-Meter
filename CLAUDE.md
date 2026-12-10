# Xreading Progress Checker — notes for Claude

- **One logic file, two front ends (decided Dec 2026).** All snapshot logic
  (CSV parsing, the class map, the review checks, building the page blocks)
  lives in `classmap.js`. `admin.html` (main tool, browser) and
  `update-reading-progress.js` (Node, for automation) only handle input and
  output. Every behaviour change goes into `classmap.js` so both tools get it;
  never add logic to a front end. Run `node --test` after changes.
- **Never guess class membership.** Unknown Classes values, vanished or
  sharply shrunk classes, and class lines under 4 students must be resolved by
  a person before anything is written. Don't add pattern rules (like "any
  Junior College name") — map names in the page's `MAP` block instead.
- The raw Xreading CSVs hold student data and are git-ignored. Never commit
  them, and don't put them in test fixtures (tests use made-up data).
- Deploying is `git push` of `reading-progress.html` (GitHub Pages).
