# Animation safety net

Tests that say whether a change left her animation alone. They exist so the animation code can be
refactored in small steps: each step must leave every number below unchanged, or say why not.

Two layers, both playing the same scenarios (`scenarios.mjs`) on a fake clock with seeded dice.

## 1. Traces (no browser, part of `npm test`)

`tests/animation-trace.test.js` runs her with a sprite that only counts, steps the clock 1/120 s at
a time and records, for every scenario:

- the **trace**: every pose field and her placement (`root`/`canvas` transforms), whenever it changes;
- the **cues**: every `fx.*` and `voice.*` call an act makes, with its time and arguments.

The recordings are in `golden/trace/` (one JSON file per scenario). They are plain arithmetic, so
they are the same on every machine. Numbers are rounded to 5 places.

```
npm test                    fails with the scenario, the time and the first field that changed
npm run golden:update       re-record, after a change that is meant to change how she moves
```

Scenarios: every act (directional ones in both `dir` and both `facing`), the stances and modes she
rests in (`stand`, `hip`, `sit`, `lie`, `peek-*`, `sleep`, `sleep-sit`, `fall`, `ko`), and a few acts
played over a stance (`combo/...`, to catch drawing swaps).

Not covered yet: held, flying, pointing, the physics of a throw, wandering and the timers
(`behave()`), and everything that needs windows. They are the subject of later stages.

## 2. Pictures (a browser page, `npm run visual`)

`harness.html` plays the scenarios with the real WebGL sprite and compares pictures. Software GL
(SwiftShader) is forced so a graphics card does not change the result. No dependencies: a small
server in `scripts/visual.js` and a browser to point at it (Electron by default).

```
npm run visual                      against golden/digest.json: coarse digests (12x16 cells per frame)
npm run visual:update               rewrite golden/digest.json
npm run visual:ab -- ../capri-base  against another checkout of the project: exact pixels
```

Use **A/B** while working: check out the commit before your change next to this one
(`git worktree add ../capri-base <commit>`), run `visual:ab`. It compares the traces, the cues and
every pixel of every kept frame, and writes the frames that differ to `__out__/` (`<id>-this.png`,
`<id>-other.png`). Both trees need `assets/` and their own `tests/visual/`.

The **digests** are for the long run: they cope with a machine that antialiases a little differently.
Their limits (`--digest-mean` and `--digest-cell`; defaults 2 and 48 on a 0-255 scale)
are a first guess. Make the digests on one machine, run `npm run visual` on another, and tune the
limits to what the real differences look like. Record the digests on the machine you trust, and
re-record them only on purpose.

Options: `--only <text>` (scenario ids containing it), `--part k/n` (the k-th of n slices, for a run that must be cut into pieces; with `--update` the slices add to the recorded digests), `--driver electron|chrome`,
`--chrome <path>` or `CAPRI_CHROME` (a Chrome or chrome-headless-shell, for machines without
Electron), `--pixel-tolerance <0-255>`, `--max-diff-pixels <n>`, `--digest-mean <n>`, `--digest-cell <n>`, `--timeout <s>`.

A full pass draws about 450 frames at roughly a third of a second each in software GL: a few minutes.

## When she changes inside

The scenarios and the setups live in `src/renderer/js/dev/` (`scenarios.js`, `capri-setups.js`: development
support, not loaded by the app; the gallery uses them too), and `adapter.mjs` / `scenarios.mjs` here re-export
them so that a tree checked out for an A/B comparison finds them where the harness looks.

`capri-setups.js` is the only file that knows how Capri is built inside: how long an act lasts, how to
put her into a stance, how to reset her between scenarios. When a refactor moves those internals,
change that file, never the goldens.
