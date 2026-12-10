# Xreading Progress Checker

A self-contained student-facing reading-progress page for First Year English,
plus the local tools used to refresh its class snapshot.

## Files

- **reading-progress.html** — the published student page (a personal points
  calculator + a class "how we're climbing" ladder). This is the file embedded
  in an iframe on the class blog. Hosted via GitHub Pages. It also stores the
  term settings, the saved **class map** and last week's numbers, which the
  tools read back.
- **admin.html** — the main tool. Reads an Xreading CSV export *locally*
  (nothing uploads), asks you to review anything new or odd, and produces an
  updated `reading-progress.html`.
- **update-reading-progress.js** — the same thing from the command line
  (`node`), for automation.
- **classmap.js** — the logic both tools share. **classmap.test.js** — its
  tests (`node --test`).

## Updating the published numbers

1. Export the latest class data from Xreading as a CSV.
2. Either:
   - open `admin.html`, load `reading-progress.html` (step 1), drop in the CSV
     (step 2), resolve anything listed under **Review classes**, then download
     and save it over `reading-progress.html`; **or**
   - run `node update-reading-progress.js "your-export.csv"` in a terminal and
     answer its questions.
3. Commit and push the updated `reading-progress.html`:

   ```bash
   cd '/Users/Geoff/Library/CloudStorage/OneDrive-公立大学法人旭川市立大学/Xreading Progress Checker'
   git add reading-progress.html
   git commit -m "Update snapshot"
   git push
   ```

### The class review (why the tool sometimes stops)

Xreading's export is not consistent: since Nov 2026 it has sometimes listed
classes twice ("Nursing English 1, Nursing English 1") and sometimes under two
names ("Junior College Spring 2026, Junior College 2026"). So the tools never
guess which class a student belongs to:

- Each distinct value of the export's **Classes** column must be mapped once
  to a class line, to **(cohort only)** (counted in "All classes" only) or to
  **(exclude)** (test/instructor accounts). Exact repeats of one name are
  merged automatically. Your choices are saved in the page's `MAP` block, so a
  name you have mapped is never asked about again, and every change shows in
  git.
- Once all names are mapped, the counts are compared with last week's. A class
  that vanished, shrank below 80% of last week, or would show fewer than
  4 students needs a confirm click. (A small class you approve is remembered.)
- Nothing can be downloaded or written until every item is resolved. Run
  without a terminal (e.g. automated), the command-line tool lists the items
  and stops with an error instead of deciding.
- **New school year:** expect the new class names to be asked about and the old
  classes to be reported as gone. That's the tool working, not a fault.

### Design decision: one logic file, two front ends

`admin.html` is the main tool; `update-reading-progress.js` exists for
automation. **All the logic lives in `classmap.js`, which both load. Any change
to how the export is read, checked or turned into the page goes there, so both
tools always get it.** Don't add logic to either front end, and run
`node --test` after any change. (The old Python tool was retired in Dec 2026
because it was a second copy of the logic that could drift out of step.)

**`git push` *is* the deploy — there is no separate hosting step.** GitHub Pages
serves the site directly from this repo, so pushing republishes it automatically
(~1 minute later). The live page and the blog iframe then both show the new
numbers — nothing to upload anywhere, and nothing to change on the blog.

- Confirm it went live: the repo's **Actions** tab shows a "pages build and
  deployment" run — a green check means it's published. Or just reload the page.
- If your own browser still shows old numbers, hard-refresh (Cmd-Shift-R); it's
  just local cache.
- Only ever commit `reading-progress.html`. The CSV stays out (see Privacy).

## Privacy

The raw Xreading CSV contains student names, IDs, and usernames and is **never**
committed (see `.gitignore`). The published page contains only aggregate counts.
