# Pose fields

Generated from `pose-fields.json` by `npm run schema:update`; do not edit.

The fields an act may set, and the other things the sprite is given each frame. "Range" is a sanity
limit that catches typos (19 for 0.19); it is several times what the shipped acts use and does not
limit the art. "Mirrored": the field is flipped with the act's direction (`lean` = direction times
which way she faces; `dir` = the direction only; `leanX` = the x of a pair).

| Field | Role | Type | Default | Range | Unit | Mirrored | Meaning |
|---|---|---|---|---|---|---|---|
| `head` | pose (sprite) | number | `0` | -1.5 to 1.5 | rad | lean | Head tilt, radians, sprite space; mirrored with the act's lean. |
| `mane` | pose (sprite) | number | `0` | -1.5 to 3 |  |  | Mane flare: positive bristles, negative settles. |
| `hair` | pose (sprite) | number | `0` | -30 to 30 | px |  | Mane sway, in pixels. |
| `tilt` | pose (body) | number | `0` | -45 to 45 | deg | dir | Whole-body lean, degrees, on screen; mirrored with the act's direction. |
| `bob` | pose (body) | number | `0` | -150 to 150 | px |  | Vertical offset, in pixels; negative is up. |
| `sx` | pose (body) | number | `1` | -3 to 3 |  |  | Horizontal squash and stretch; a negative value mirrors her. |
| `sy` | pose (body) | number | `1` | 0.1 to 3 |  |  | Vertical squash and stretch. |
| `armL` | pose (sprite) | number | `0` | -3.3 to 3.3 | rad |  | Left arm, radians; positive raises it. |
| `armR` | pose (sprite) | number | `0` | -3.3 to 3.3 | rad |  | Right arm, radians; positive raises it. |
| `longL` | pose (sprite) | number | `1` | 0.2 to 4 |  |  | Left arm drawn longer than it is; 1 is as drawn. |
| `longR` | pose (sprite) | number | `1` | 0.2 to 4 |  |  | Right arm drawn longer than it is; 1 is as drawn. |
| `smear` | pose (sprite) | pair | `[0,0]` | -80 to 80 | px | leanX | [x, y] trail of head multiples, in pixels; x is mirrored with the act's lean. |
| `echo` | pose (sprite) | pair | `[0,0]` | -80 to 80 | px | leanX | [x, y] green and red afterimages, in pixels; x is mirrored with the act's lean. |
| `kickL` | pose (sprite) | number | `0` | -1.6 to 1.6 | rad |  | Left lower leg swinging outward, radians (when she sits). |
| `kickR` | pose (sprite) | number | `0` | -1.6 to 1.6 | rad |  | Right lower leg swinging outward, radians (when she sits). |
| `arms` | alias | number |  | -3.3 to 3.3 | rad |  | Both arms, radians; positive raises them. Spelled out as armL and armR. |
| `reach` | alias | number |  | -3.3 to 3.3 | rad |  | In directional acts: the arm on the side the act aims at, times the act's reach (which can follow a moving target). |
| `long` | alias | number |  | 0.2 to 4 |  |  | That same arm drawn longer than it is; 1 is as drawn. |
| `draw` | drawing | string |  |  |  |  | Which of her pose drawings (rig.json poses) this drawing is done on, instead of the rigged cut-out. |

Render fields (not set by acts; the renderer keeps them and sends them to the shader):

- `seed` (number, default `0`): Random seed of the drawing on screen, new for every drawing, so the line boils.
- `boil` (number, default `0.9`): How much the line boils, in pixels.
- `sit` (number, default `0`): 0 standing, 1 sitting: the thighs shrink and the lower legs ride up.
- `glitch` (number, default `0`): Strength of the glitch bands, 0 to 1.
- `glitchSeed` (number, default `0`): Which glitch bands.
- `split` (number, default `0`): Red and blue copies pulled apart, in pixels.
- `collapse` (number, default `0`): She folds in on herself, 0 to 1.
- `dissolve` (number, default `0`): She breaks into blocks and fades, 0 to 1.
- `sparkle` (number, default `1`): The stars in her reds, 0 to 1.
- `grade` (number, default `1`): How far her colours are pulled toward the show's, 0 to 1.
- `sil` (vec3, default `[0.08,0.06,0.11]`): The flat colour of a silhouette flash.
- `silAmount` (number, default `0`): How much of her is that flat colour, 0 to 1.
- `misreg` (pair, default `[-2.6,2.2]`): [x, y] offset of the violet misregistration rim, in pixels.
- `alpha` (number, default `1`): How opaque she is, 0 to 1.
