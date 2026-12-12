# Animation data

Her acts are data, not code. One JSON file per act, in `packs/core/acts/`, listed in
`packs/core/pack.json`. When the app starts, `js/acting.js` loads them through `js/anim/load.js`
and checks every file; a file that does not pass stops the app with the list of what is wrong
(file, place in the file, what was expected).

```
anim/
  pose-fields.json      every pose field: type, default, sane range, unit, how it is mirrored, which
                        shader uniform it feeds; also the render fields (glitch, alpha, ...) the sprite gets
  rig.json              where things are on her cut-out (landmarks, the arm's region, the leg line, her
                        pose drawings' places): read by the shader, sprite.js and tools/*.py alike
  cues.json             the cues the code knows how to perform (capri.js onCue / skyCue)
  POSE-FIELDS.md        the pose fields as a table (generated)
  schema/act.schema.json   generated from the tables above; editors use it (do not edit)
  packs/core/
    pack.json           { id, title, schema: 1, acts: [names, in the order they are listed] }
    acts/<name>.json    one act
```

## An act

```json
{
  "$schema": "../../../schema/act.schema.json",
  "id": "curious",
  "group": "one-shot acts",
  "note": ["What the act is for, in as many lines as it takes."],
  "priority": 1,
  "directional": true,
  "keys": [
    { "hold": 1, "pose": { "head": 0.12, "smear": [-12, 4] } },
    { "hold": 10, "pose": { "head": 0.19, "mane": 0.14 }, "cue": "notice", "note": "the look" },
    { "repeat": 4, "keys": [
      { "hold": 2, "pose": { "bob": -34 } },
      { "hold": 2, "pose": { "bob": -38 } }
    ] }
  ]
}
```

The `$schema` line makes VS Code (and most editors) complete the fields and mark mistakes as you type.

| Field | Meaning |
|---|---|
| `id` | The act's name, the same as the file name |
| `group`, `note` | For whoever reads the file; the app ignores them |
| `priority` | 0 to 9, default 0. An act is dropped while one of higher priority plays. In use: 0 stances and talking, 1 gestures, 2 reactions, 3 transitions and physical beats, 4 the finale (`victory`) |
| `fps` | Frames per second of the `hold` counts, default 12. Quick physical beats use 24. (This changes in a later stage: see the plan) |
| `loop` | Repeats forever: a stance, under other acts |
| `directional` | Drawn leaning to screen-right; played with `dir` -1 it is mirrored |
| `flip` | When it completes, she faces the other way |
| `draw` | Done on one of her pose drawings (`hip`, `lie`, `lean`) instead of the rigged cut-out |
| `keeps` | An act on top keeps the drawing under it instead of swapping the cut-out back in |
| `keys` | The drawings, in order |

A key is one drawing: `hold` frames, the `pose` it sets (anything left out falls back to the stance
underneath), and optionally a `cue`. A group (`repeat`) plays its keys over that many times.
Nothing is tweened: she changes pose on the frame a key starts.

The pose fields, their ranges and meanings are in `POSE-FIELDS.md` (and show up as hints in the editor).
A value far outside a field's range is refused when the pack loads: the range is a sanity limit that
catches a typo like `19` for `0.19`, not a limit on the art.

## Cues

A cue is a name that `capri.js` turns into effects and sounds when its key is reached. The cues that
exist are listed in `cues.json`; a key naming another one is refused. A new cue needs code (a `case`
in `Capri.onCue`, or `skyCue` for the satellite sequence) and an entry in `cues.json`: a test checks
that the two lists agree.

## Changing things

- **Edit an act**: change its file. `npm test` checks the files and tells you which animation you
  changed (`tests/animation-trace.test.js`). If the change is meant, `npm run golden:update`.
- **Add an act**: create `acts/<name>.json` and add the name to `pack.json`. A test fails if a file
  is in the folder but not in the list, or the other way round. Something has to start it
  (`capri.perform('<name>', dir)`); how a trigger is added is described in the animation plan.
- **Add a pose field**: one entry in `pose-fields.json` (a field that feeds the shader gets a
  `uniform` name; a field that moves her whole body on the page has `"target": "body"`), then use
  the uniform in the shader (`js/sprite.js`), then `npm run schema:update`. The declaration, the
  default, the copy to the sprite, the upload, the validation and the schema all follow from the entry.
  A test fails if a field's uniform is never used in the shader.
- **Move a landmark** (the neck, a shoulder, the arm's region): change it in `rig.json`; the shader,
  `SPRITE` and the art tools follow. Her pose drawings' places are there too:
  `python tools/build-poses.py hip=... --write` fills them in.
- **Add a cue or a drawing**: the code first (a `case` in `Capri.onCue`, or a pose drawing's image),
  then the table (`cues.json`, `rig.json` poses), then `npm run schema:update`.
- **See it**: `npm run dev`, then `POST /debug/command {"name": "act", "act": "<name>", "dir": 1}`
  on the bridge's port. A browser gallery is a later stage; `npm run visual` already draws every act
  (see `tests/visual/README.md`).
