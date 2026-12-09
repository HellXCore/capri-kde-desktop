# Third-party notices and attributions

Capri KDE is an independent project: its architecture and most of its code are original work,
offered under the PolyForm Noncommercial License 1.0.0. It shares a common ancestor with the
projects below and still incorporates parts of their code and assets; those parts keep the
licenses their authors granted. It is not a fork or a release of any of them, does not track
their releases, and is not affiliated with or endorsed by them.

Full terms and all Required Notices: [LICENSE.md](https://github.com/HellXCore/capri-kde-desktop/blob/dev/LICENSE.md).
This file ships with the source and with every binary build.

Required Notice: Copyright (c) 2026 mochiiwuff (https://github.com/mochiiwuff/capri-desktop)
Required Notice: Copyright (c) 2026 HellXCore (https://github.com/HellXCore/capri-kde-desktop)

## 1. Incorporated upstream code

### mochiiwuff/capri-desktop — original author of the incorporated code
- Source: https://github.com/mochiiwuff/capri-desktop
- License: PolyForm Noncommercial License 1.0.0 for current code; MIT License for code
  originating from versions up to 0.4.3 (upstream tag `v0.4.3`, commit `f839580`).
  Both texts are reproduced in LICENSE.md.
- Required Notice: the mochiiwuff line above, copied verbatim from upstream's LICENSE.

### Libes6/capri-desktop — historical starting point
- Source: https://github.com/Libes6/capri-desktop (fork of mochiiwuff/capri-desktop)
- Snapshot taken: release tag `fork-v0.2.1`, build commit
  `dbf44da23dffab44094962e127dbb585bb03f481`.
  `fork-v0.2.1` is that fork's release number, not upstream version 0.2.1; the MIT boundary
  "up to 0.4.3" refers to upstream's numbering.
- License: identical to upstream (PolyForm Noncommercial 1.0.0 + MIT notice for pre-0.4.4 code).
  Their LICENSE carries mochiiwuff's Required Notice, reproduced above.
- What came from it: the initial codebase and its cross-platform packaging fixes.

## 2. Borrowed assets and resources

### nf-gh057/capri-desktop
- Source: https://github.com/nf-gh057/capri-desktop (fork of mochiiwuff/capri-desktop)
- Taken at: build commit `3b3912d5793a0899ba257a01e3ea2df9f7f0dc53`
- Code license: PolyForm Noncommercial License 1.0.0; their LICENSE is upstream's text and
  carries mochiiwuff's Required Notice.
- Imagery: character images in `assets/capri/` come from frames of the show, a fan-made cut-out
  and fan art. That project excludes them from its code license. Rights in the underlying
  character and show belong to CD PROJEKT RED, Studio Trigger and Netflix; rights in the original
  fan contributions belong to their authors. No license to this material is granted or implied here.
- Credit: mochiiwuff (original cut-out and project) and nf-gh057 (their additions).

## 3. Fonts

Bundled through the `@fontsource/chakra-petch` and `@fontsource/jetbrains-mono` packages
(version 5.3.x). Both packages are themselves marked `OFL-1.1` and contain a `LICENSE` file,
which is shipped inside the package.

- **Chakra Petch** — Copyright 2018 The Chakra Petch Project Authors
  (https://github.com/m4rc1e/Chakra-Petch.git)
- **JetBrains Mono** — Copyright 2020 The JetBrains Mono Project Authors
  (https://github.com/JetBrains/JetBrainsMono)

Licensed under the **SIL Open Font License, Version 1.1**; full text in `LICENSES/OFL-1.1.txt`
(and in each package's `LICENSE`). The copyright lines above are the ones published with the
fonts; the exact line shipped in the package version you build against takes precedence.

OFL conditions that apply here: the fonts may be bundled and redistributed with the application,
but each copy must contain the copyright notice and the OFL text; the fonts may not be sold by
themselves; they may not be distributed under any other license (they are **not** covered by this
project's PolyForm terms); a modified version may not use a Reserved Font Name without written
permission.

## 4. Libraries and runtime

Production dependencies (see `package.json` / `package-lock.json` for exact versions):

| Component | License | Notes |
| --- | --- | --- |
| Electron | MIT | bundles Chromium, Node.js, V8 and FFmpeg under their own licenses; ship Electron's `LICENSE` and `LICENSES.chromium.html` from the distribution with every build |
| electron-updater | MIT | |
| koffi | MIT | native FFI |
| @fontsource/chakra-petch, @fontsource/jetbrains-mono | OFL-1.1 | see section 3 |
| electron-builder (build-time only) | MIT | not shipped |

Their license files travel inside `node_modules` in the packaged application. A complete,
generated list for the exact dependency tree of a release should accompany that release.

## 5. Relationship to the other projects

This project is developed independently. Its architecture, features and behaviour are its own,
and its authors are responsible for them. The upstream projects and their contributors do not
review, endorse or support this project; please do not send them bug reports about it. Names and
links appear here for attribution and provenance only.

## 6. Intellectual property, trademarks and removal

Capri / Project Capricorn, Cyberpunk and Cyberpunk: Edgerunners belong to CD PROJEKT RED,
Studio Trigger and Netflix. This is an unofficial, non-commercial fan project with no affiliation
and no endorsement. No trademark rights are granted, and nothing in this project's licenses gives
any right to the underlying character or anime material. Original fan contributions remain the
work of their respective authors, credited above.

## 7. Passing these notices on

Anyone who redistributes any part of this project — source, fork, AppImage, deb or any other
build — must include LICENSE.md (with all four Required Notice lines and the MIT notice), this
file, and the texts in [LICENSES](https://github.com/HellXCore/capri-kde-desktop/blob/main/LICENSE/). A URL alone is not sufficient for the Required Notices:
they must be copied as text.
