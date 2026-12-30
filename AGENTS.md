# AGENTS.md: working on Linksabbieger

A GNOME Shell extension that stands in for the default browser. It asks in an overlay which browser opens a link, or follows rules. Two things come before everything else: a link must never get lost, and it must never open in a browser that the user didn't mean.

## Commands

| Task | Command |
| --- | --- |
| Tests without GNOME | `npm test` (Node 22 or newer, no packages) |
| Tests with GNOME | `tests/gnome/run.sh`, or `tests/gnome/run.sh overlay "short links"` for some of them |
| Packages | `scripts/build.sh`, or `scripts/build.sh deb rpm` for some of them |
| Tests with GNOME and the package from `dist/`, in a container | `tests/gnome/container.sh quay.io/fedora/fedora:45`, with `ZIP=1` for the ZIP |
| Try it | `gnome-extensions install --force dist/*.zip`, then log out and back in |

`tests/gnome/run.sh` starts its own headless Shell with an empty home folder and stand-ins for browsers, so it can't touch your session. It needs gnome-shell, gjs and `dbus-run-session` (`dbus-daemon` on Fedora). Run it on every GNOME version in `metadata.json` before adding one there. It needs neither a screen nor a GPU. After changes to timing also run it with `ANIMATIONS=1`.

The stand-ins don't cover real browsers. After changes to `openIn()`, `launcher.js` or `lib/browsers.js`, check in Firefox and Chromium, each as a package of the distribution and as a Flatpak, that a link opens once, in the right profile, and that the window comes to the front, after a choice and by a rule, with the browser running and not. Also open several links at once in a browser that isn't running, at least ten times: losing one is a matter of timing. Quit it properly in between, because after a crash Firefox's recovery page takes the place of a tab.

## Where things are

| Place | What it does |
| --- | --- |
| `extension/extension.js` | Receives links, finds out about the moment (app, keys, pointer, running browsers), runs the queue |
| `extension/prompt.js` | The overlay |
| `extension/launcher.js` | Hands links to browsers, one process at a time |
| `extension/desktop.js` | Desktop files, the default browser, the D-Bus name, starting browsers. Shared by the Shell, the settings and the helper, so it must not import from any of them |
| `extension/handler.js` | The helper that opens links while the extension doesn't run |
| `extension/shorteners.js` | Looks up short links |
| `extension/prefs.js`, `extension/prefs/` | The settings window |
| `extension/lib/` | Links, rules, browser entries and rules in words. Plain JavaScript without GNOME |
| `extension/data/` | Desktop file, D-Bus service and icon. `@HANDLER@` becomes the path of `handler.js` |
| `packaging/` | What only the packages need: metadata for software centers, and the `.deb`'s control and copyright files |
| `rpm/` | RPM spec |

## How a link gets here

The desktop file has `DBusActivatable=true`, so apps and portals call `Open` on the bus name `ch.lkmc.Linksabbieger`. The extension owns that name and no process has to start. If nobody owns it, the bus starts `handler.js`, which gives the name back as soon as the extension wants it.

A package brings the desktop file, the service and the icon. If the extension is in the home folder, `registerApp()` writes them. `TryExec` in the desktop file points to `handler.js`: when the extension is removed, GNOME ignores the file and links go to another browser. That only works while `handler.js` is executable.

## Packages and releases

`scripts/build-deb.sh` decides which files a package installs, and the RPM is made from the `.deb`. `scripts/build-rpm.sh`, `scripts/test-rpm.sh` and `.github/workflows/zai-code-review.yml` are the same in all repos of L-K-M, so don't change them here. There's no Flatpak, because a sandboxed app can't add an extension to the Shell.

CI installs the package on Fedora and Ubuntu and runs the GNOME tests against it, and once against the ZIP. On openSUSE it only installs the package. A new GNOME version needs an entry in `metadata.json`, in the matrix in `ci.yml` and in the README.

For a release, give the entry in `CHANGELOG.md` a version and a date and merge that. Then run `scripts/release.sh X.Y.Z --push` on `main`. It changes the version in `package.json`, `metadata.json` and the README. The tag makes `release.yml` run CI again and publish the packages that passed.

## Rules of the design

- Links come from outside and the Shell runs on one thread. No JavaScript regular expressions on addresses with patterns from the settings: `GLib.Regex` gives up, `RegExp` doesn't. Wildcards have their own matcher.
- `parseLink()` has to agree with browsers about the site, port and path. A test compares it with `URL` on 100,000 odd addresses. GLib converts international names a little differently, so `readHost()` leaves the characters in `DISPUTED` alone, and the overlay shows them encoded. That was checked for every Unicode character with GLib 2.88 and 2.90.
- What can't be known is `null` and never makes a rule apply. The helper knows neither keys nor windows, and an unfinished condition has no value.
- A damaged setting must not stop links. The `read…()` functions leave out what makes no sense.
- Settings outlive versions. After an update the Shell runs the old code until the next login, but the settings window, the helper and the schema are new at once. So never remove a key or change its type: code that reads a missing one fails and loses the link. `readRules()` leaves out rules with anything in them that it doesn't know, and an unknown action asks. New fields in an action or a browser entry are overlooked, so these must never change where a link goes.
- Browsers forget links that come while their first window is on the way, or from several processes that start together. GLib starts one for each link if a browser takes only one, as Firefox does. With four links at once, its Flatpak lost one in half of the cold starts, and Fedora's package in one of 14. So every browser gets one process at a time, see `launcher.js`. Apps that aren't browsers get everything at once, because they may never show a window.
- IDs of browser entries come from the app and its arguments, so rules find a browser again that was removed and added later. Don't change how they're made.
- The app's ID stays `ch.lkmc.Linksabbieger`. The setting for the default browser contains it, so with another one links would open somewhere else after an update.
- Calls through `x-linksabbieger://` may only contain web addresses. Any page can offer such a link.
- The favourite is below the pointer when the overlay opens, so a second click opens the link there. Near the right and the lower edge of the screen the overlay turns around for that, see `_turnAround()`.
- The overlay must not become a window, and it stays below dialogs of the system. It waits while anything else has the keyboard, such as a dialog, the window switcher or the screenshot tool. It closes menus in the panel, which would cover it: a link in a notification leaves the calendar open.
- A remembered choice goes to the place in the rules where the link is decided while no key is held, see `remember()`. The rules further up go on working, such as one that asks while Shift is held.
- Questions that wait for an answer survive `disable()`, and so do links that wait for a browser. The Shell switches extensions off when the screen gets locked, and for a moment also when another extension is switched off.
- A key that was already held when the overlay opened must not choose a browser, so repeated key events count only for moving.
- The text in the settings follows GNOME: title case for buttons, menus and page titles, sentence case for the rest.

## Traps

- **GNOME 50 and 51 differ.** GNOME 51 has no `Shell.GLSLEffect` and handles input with controllers and gestures instead of `vfunc_…_event`. Those exist in 50 too, so this code uses only them. In 50, `global.focus_manager` doesn't see keys while something holds a grab, so the overlay moves the focus itself.
- `KeyController.get_state()` returns four values in JavaScript, first a boolean. With Sticky Keys, Ctrl is latched instead of pressed.
- `LongPressGesture` with a duration of 0 misses a click whose press and release arrive together. Use `ClickGesture` with `recognize_on_press`.
- An actor takes on the text direction of its parent when it's added. Set it afterwards.
- Never let GJS clear away a `Gio.Settings` in the Shell. If any setting changes at that moment, the garbage collector and dconf's thread wait for each other, and the desktop freezes for good ([gjs#696](https://gitlab.gnome.org/GNOME/gjs/-/issues/696)). So the extension creates its two only once and keeps them, also in `disable()`. GNOME leaves some behind itself, for example with each notification and when the overview closes, so the tests clear them away while no setting changes.
- Export objects on the bus with one `Gio.DBusInterfaceInfo` that stays. GJS prepares a table of methods for each one and never gives it back, and GLib finds that table by the address. So a new one at the address of an old one gets dead methods, and every call fails with "No such method". This took about ten rounds of switching the extension off and on, as the lock screen does.
- An exported object goes off the bus when nothing in JavaScript holds it any more.
- With animations off, `ease()` calls `onComplete` at once. Read everything you need from an actor before that.
- Desktop files without `StartupNotify` (Chromium on Fedora) get no activation token, and a running browser then stays in the background. `openIn()` adds it.
- Outside of an input event, such as in a timer or after an `await`, `global.create_app_launch_context(0, -1)` gets the time 0. Then a running browser stays in the background too, and after about a second GNOME takes it for started, so `launcher.js` would send the next link too early. Pass the time when the link was opened. The time when the browser gets it would be wrong: it would push itself in front of someone who has gone on working.
- `launch_uris_async()` reports the process and the startup sequence only later, with the signal `launched` of the context.
- `GioUnix.DesktopAppInfo.new_from_keyfile()` makes an app without an ID, so its systemd scope is named after the program.
- GTK's `activate()` on a button waits 250 ms before it clicks. Tests emit `clicked`.
- Firefox 162 keeps profiles in `~/.config/mozilla/firefox`, older versions in `~/.mozilla/firefox`. The profiles in its own menu are in a database in `Profile Groups`, whose name is `StoreID` in `profiles.ini`. They open with `--profile PATH`.
- A Flatpak can't see the profiles of the same browser from another package, and inside it `~/.mozilla` is what's in `~/.var/app/ID/.mozilla` outside. A running Firefox answers only to the path of its profile as it knows it itself, so `profileFolders()` has both. Snaps have their profiles in `~/snap/NAME/common`, under the same path inside and outside.
- Chrome, Brave and Edge install two desktop files. The hidden one claims links too, so a list of browsers needs `should_show()`.

<!-- shared-rules:start -->

## Working practices

- Follow explicit task instructions over the default workflow below.
- Writing the code is not finishing the task. A task is finished when
  its changes are merged to main through a PR that passed CI and review,
  or when the user explicitly accepts a different end state.
- Start every task on current code. Fetch first, then cut the task
  branch from origin/main — never from a stale local branch or an old
  checkout. To continue existing work, rebase or merge the latest
  origin/main into it before editing. Never overwrite existing work to
  update.
- Resolve ambiguity before making consequential changes. State low-risk
  assumptions; ask when scope, safety, or expected behavior is unclear.
- Keep changes focused. Do not modify unrelated code, formatting, or comments.
- Prefer surgical edits over whole-file rewrites when the result is equivalent.
- Stage only intended files. Inspect the diff before committing.

## Communication

- Be concise, factual, and direct. Preserve necessary context and uncertainty.
- Avoid praise, motivational filler, emojis, and em dashes in new prose.
- Address the reader directly in user-facing copy.
- Report what was verified and what remains unverified. Never imply that an
  unavailable check passed.

## Code design

- Prefer early returns and shallow nesting. Separate logical blocks with
  blank lines.
- Use descriptive constants or enums for meaningful or repeated values.
  Use existing standard definitions for protocol/specification constants.
  Keep obvious, one-off values inline.
- Use enums for behavioral modes that would otherwise require ambiguous
  boolean arguments.
- Default members to private. Widen visibility only for required consumers,
  and review the change as an API design decision.
- Follow the repository's declared dependency boundaries. UI and controllers
  must use application services rather than directly accessing databases,
  subprocesses, sockets, or other low-level mechanisms.
- Encapsulate low-level mechanics behind domain-oriented interfaces.
- Reuse genuinely shared logic. Avoid speculative abstractions and layers
  that only forward calls.
- Prefer pure functions for business rules and immutable data where practical.
  Isolate side effects; document non-obvious state ownership or synchronization.
- Explain non-obvious intent, constraints, and tradeoffs in comments.
  Do not narrate obvious code. Add examples or diagrams when they clarify it.

## Validation and errors

- Validate untrusted input at entry points. Where practical, represent valid
  states in types and enforce persistent invariants in database schemas.
- Represent absence and failure explicitly.
- Use assertions for internal programming invariants, not external-input
  validation or required runtime error handling.
- Prefer explicit, actionable errors over silent failure or undocumented
  fallback. Document intentional recovery behavior.
- Never report a skipped or failed operation as successful.

## Bug fixes

1. Identify the root cause and define an observable success criterion.
2. Add a regression test and observe the relevant failure before fixing it.
3. Implement the fix and observe the test passing.
4. Check surrounding behavior for regressions and architectural consistency.

If an automated regression test is impractical, document the reproduction
and verification procedure. State any inability to reproduce the failure.

## Verification

- Run relevant tests and lint after changes.
- Choose coverage by affected behavior and risk, not patch size.
- Use integration or end-to-end tests for critical workflows and boundaries;
  test isolated business rules at the lowest effective level.
- Run broader suites for cross-cutting or high-risk changes, and the full
  required release checks before releasing.
- Validate the requested command, options, platform, and configuration.
  Unrelated green CI is not proof that the reported problem is fixed.
- Recheck after the final edit. Distinguish local checks from CI results.

## Commit messages

- Use a capitalized, imperative subject without a final period.
- Target 50 characters; never exceed 72.
- Separate the subject and body with one blank line.
- Wrap body text at 72 characters.
- Explain what changed and why. Leave implementation mechanics to the code.

## Implementation and review

Unless explicitly instructed otherwise:

1. Work on a focused branch cut from the latest origin/main and open a PR
   against main before reporting the task as done.
2. Inspect CI results and completed review feedback for the latest commit.
   A successful reviewer job does not mean the review found no problems.
3. Address important findings or explain why they do not apply. Handle minor
   findings according to the stopping rules below.
4. Evaluate each fix in the surrounding project, add regression coverage,
   and rerun affected checks before pushing.
5. Repeat until a stopping criterion is met.
6. Merge without asking again once the stopping criterion is met, required
   checks pass on the latest commit, and no unresolved blockers or required
   human review requests remain.

### Reviewer context limits

The automated PR reviewer does not see the user's original prompt or
conversation. It may suggest changes that go against or beyond what the
user asked for. Do not implement such suggestions. Note each conflict and
report it to the user at the end of the thread.

### Automated review stopping rules

Judge findings by verified impact, not the reviewer's severity label.
Important findings concern correctness, security, data loss, broken builds,
or materially degraded behavior/performance.

Track completed review rounds and consecutive rounds without important
findings. Reruns of the same revision and integration failures do not count.

- No applicable actionable feedback: finish immediately.
- First minor-only round: optionally fix worthwhile, low-risk findings.
  Do not manufacture another push merely to obtain another review.
- Two consecutive rounds without important findings: stop responding to
  automated nitpicks, even if actionable minor suggestions remain.
  Defer worthwhile leftovers rather than continuing the cycle.
- A confirmed important finding resets the minor-only streak. Address it
  and verify the fix before continuing.

After ten completed rounds, enter stabilization:

- Stop optional cleanup, refactoring, and nitpick fixes.
- One completed review without confirmed important findings is sufficient
  to finish, even if minor suggestions remain.
- Continue only for confirmed important defects. If resolving them stalls,
  report the blockers rather than continuing indefinitely.

These limits end optional automated-feedback work. They do not waive
confirmed blockers, unresolved human review requests, or required checks.

### Reviewer integration failures

After two consecutive reviewer-integration failures, stop and report the
review gap. Do not treat failures as approval. An explicit user instruction
may waive review; report that waiver rather than claiming review passed.

## Ending a task

- A task ends with its changes merged to main — not with code written,
  and not with a PR merely opened. An open PR is work in progress:
  monitor CI on the latest commit, address review findings per the
  stopping rules, and merge once the criteria are met.
- Never finish with uncommitted changes or unpushed commits in the
  worktree. Commit, push, and open or update the PR first.
- If a step is impossible (missing push access, CI failure, reviewer
  outage), report the exact blocker instead. Never present unreviewed or
  unmerged work as finished.
- Before finishing, confirm: the requested behavior is implemented
  without unrelated changes; relevant checks pass on the latest code;
  important review findings are addressed or rejected with reasons;
  deferred suggestions, remaining risks, and validation gaps are
  disclosed.
- The final response states where the work stands: branch, PR, CI
  status, review rounds completed, and whether it is merged.

<!-- shared-rules:end -->
