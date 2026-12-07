# PROJECT_CAPRICORN_KDE_DESKTOP // SYSTEM_STATUS

[![License: PolyForm NC 1.0.0](https://img.shields.io/badge/License-PolyForm%20NC%201.0.0-orange.svg)](LICENSE)
[![Platform: Wayland](https://img.shields.io/badge/Platform-Wayland%20%2F%20KDE%20Plasma-orange.svg)]()
[![Language: JavaScript](https://img.shields.io/badge/Language-javascript-brightgreen.svg)]()

> `STATUS: ACTIVE`  
> `ENCRYPTION: QUANTUM_READY`  
> `LOCATION: NIGHT_CITY_NET`  
> `OVERRIDE:` Based on [Libes6/capri-desktop](https://github.com/Libes6/capri-desktop) for running in **KDE Plasma 6.8**.

---

### Key changes in this progect:

<pre>
- <b>X11 (Legacy):</b>               Extended compatibility support
- <b>XWayland (Compatibility):</b>   Basic compatibility support
- <b>Wayland (Native):</b>           Support unavailable due to technical limitations
- <b>KDE Plasma 6 XWayland:</b>      Full compatibility (Maintained)
- <b>KDE Plasma 6 Wayland:</b>       Full compatibility (Testing)
</pre>

### Other version:
* Original [windows version](https://github.com/mochiiwuff/capri-desktop)
* [multiplatform version](https://github.com/Libes6/capri-desktop)

---

## 📊 SYSTEM_LOAD // PROGRESS_BAR

**CORE_COMPILATION_PROGRESS:**

```
[ PROTOCOL: INITIALIZED ]
[ PROGRESS: 90% // SYSTEM_STABLE ]
[ █████████████████████░░ ]
```

---

## 🛠️ FUNCTION_MATRIX // ROADMAP

| MODULE_ID | STATUS_INDICATOR | SUBSYSTEM // FUNCTION |
| :--- | :---: | :--- |
| **`[ COMPLATED ]`** | 🟪 | `[LINUX_OLD_API]` // Native X11 support* |
| **`[ COMPLETED ]`** | 🟪 | `[NET_CONTROL_HOOKS]` // Interction @user with Capri |
| **`[ COMPLETED ]`** | 🟪 | `[CORP_SPY_MODULE]` // Interction Capri with desktop |
| **`[IN_PROGRESS]`** | 🟦 | `[PROTOCOL_XWAYLAND_UI]` // Full XWayland support |
| **`[IN_PROGRESS]`** | 🟦 | `[PROTOCOL_WAYLAND_UI]` // Native Wayland support |
| **`[DEPRECATED]`** | ⬛ | `[MULTI_PLATFORM_API]` // Multi-platform support |

---

## 💾 RECON_DATA // SUBSYSTEM_DETAILS

### 🟣 IMPLEMENTED // STABLE_BUILDS
- [x] `[CORE-01]` UNKNOWN_ERROR
- [x] `[LEGACY-89]` LINUX_X11_ENVIRONMENT (without extended features)
- [x] `[UI-01]` Greating, splashscreen
- [x] `[UI-02]` Basic overlay animation
- [x] `[UI-03]` Sleping mask, waiting
- [x] `[UI-04]` Drag/click/throwing interaction
- [x] `[UI-05]` Window tracking, sitting on other windows
- [x] `[UI-06]` Summon, jump to cursor
- [x] `[UI-07]` CAPRI_AGY_HOOK
- [x] `[UI-08]` Possess your windows
- [x] `[NET-02]` Chat with an already installed Ollama or API provider
- [x] `[SCR-02]` Tracking the mouse position, 
- [x] `[SCR-04]` Capri is watching your desktop (Implement linux screenshot tools)
- [x] `[SCR-05]` Game detecting
- [x] `[SEC-06]` foreground-app detection, installed-app discovery/closing
- [x] `[SEC-07]` Secure password(API_KEYS) store throw kwallet
- [x] `[SEC-08]` Media keys
- [x] `[FILES-01]` File search
- [x] `[FILES-05]` Opening folders
- [x] `[INP-02]` CTRL+ALT+C
- [x] `[CORP-04]` KDE_WAYLAND_ENVIRONMENT
- [x] `[DB-01]` UNKNOWN_ERROR

### 🔵 IN_PROGRESS // COMPILING
- [ ] `[NET-01]` UNKNOWN_ERROR
- [ ] `[NET-02]` Assistant hooks
- [ ] `[SCR-01]` User detecting, tracking activity
- [ ] `[SCR-03]` Following the mouse position
- [ ] `[SCR-04]` Feel desktop load
- [ ] `[AI-03]` Reminders
- [ ] `[AI-01]` Claude co-work
- [ ] `[CORP-03]` WAYLAND_ENVIRONMENT

### 🔴 NOT_IMPLEMENTED // QUEUED
- [ ] `[BOOT-01]` Linux login startup
- [ ] `[AI-02]` UNKNOWN_ERROR
- [ ] `[CROSS-01]` UNKNOWN_ERROR

### ⚫ DEPRECATED // DROPPED
- [ ] `[LEGACY-67]` WINDOWS_ENVIRONMENT
- [ ] `[CORP-02]` MACOS_ENVIRONMENT
- [ ] `[CORP-05]` UNKNOWN_ERROR

---

```
[ EOF // КОНЕЦ ПАКЕТА ДАННЫХ ]
[ SYSTEM_VERSION: v0.2.2-alpha ]
```
## Install

### Quick start (Linux, prebuilt binaries)

Grab the latest AppImage from the [Releases page](https://github.com/HellXCore/capri-kde-desktop/releases).

### From the source (Linux, developers)

You need [Node.js](https://nodejs.org) 22.12+ and `npm ci`

```bash
git clone https://github.com/HellXCore/capri-kde-desktop.git
cd capri-kde-desktop
npm install
npm start
```

Linux x64: `npm run dist` → AppImage and DEB. Requires X11 or XWayland; native Wayland is not supported.
You need to use the `--ozone-platform=x11` flag when launching it in a Wayland session.

<details>
<summary>Builds</summary>

`npm start` launches from source. `npm test` checks hooks, platform dispatch and release safeguards. `npm run test:smoke` starts the real app with isolated temporary settings and exits once the renderer has loaded its assets and initialized. Smoke tests use reduced motion. Headless Linux CI runs a compositing window manager and software WebGL; normal launches retain automatic GPU selection. It does not install hooks, call AI providers or change your settings.

</details>

# Capri

Capri, the *Project Capricorn* construct from Cyberpunk: Edgerunners season 2, lives on your desktop
and tells you what your coding AI is up to: **Claude Code**, **Codex** or **Antigravity**. She teleports,
glitches, comments on every action, comes to find you when it needs your permission, and loses it when the job is done.

![Capri telling you Claude is done](docs/done.png)

![Teleport, frame by frame](docs/teleport.png)

## What she does..should be able to do...

```
[ PROTOCOL: INITIALIZED ]
[ SELFTESTING.. ]
[ -UNKNOWN_ERROR- ]
[ PROGRESS: 90% // SYSTEM_STABLE ]
[ █████████████████████░░ ]
```

- **When she starts**: she grabs your screen. Its edges crackle red, her left hand slams onto its edge, then her
  right, her arms reach in along them as she hauls herself up, and her face hits the glass (a white flash, an ink
  one, her colours apart, the screen shaking). She looks around, blinks, opens her mouth wide on "hi" (a tag pops
  by her face, her name typed under it), lets go of the right edge to wave at you with her clawed hand, grabs it
  again, glances at where she's going, and lets go: her arms break into shards from her hands in, and her head
  crouches and dives down to her spot, where her body unfolds from her face.

  ![Her intro: her hands on the edges, her face hitting the glass, the wave, holding on again](docs/intro.png)

- **While Claude works**: a ticker over her head shows the current action
  (`EDITS gigs.ts`, `RUNS npm test`, `GREPS "paginate"`…) and she sheds little data glyphs.
  When Claude runs a command or goes on the web, red sparks fly off her fingers; sitting on a window,
  she jacks into it and the lightning runs along its edge.
- **When Claude goes quiet mid-task** (thinking it over, or a slow local model): after 15 seconds the ticker turns
  violet and counts the seconds (`THINKING… 45 s`), and she keeps herself busy (a spin, a look around, the satellite
  once). After 40 seconds she says something about it; after two minutes she tells you nothing's stuck.
- **When Claude needs you** (permission, question): she teleports next to your mouse, mane bristling, and won't let it go.
  If you're on another window, she goes to Claude's window instead and points at it with her finger (a dashed line,
  brackets on its corners, `CLAUDE` on a tag): that's where the question is. She stops once you've answered.
- **When a command fails**: red impact frame, she gets knocked back, heavy glitch, and the error line that actually matters.
- **When it's done**: she teleports to the middle of the screen and goes into her victory sequence:
  a wind-up with her mane pulled in, a stretched smear frame, then arms flung up and mane exploding under
  manga speed lines and a shockwave, a manic laugh with an anime cut-in of her grin. Once she's back down,
  the summary (`12 actions · 3 files changed · 2m 14s`) and Claude's last sentence.
- **When Claude answers and you're on another window**: she shows you its whole answer, in a wider panel that
  scrolls (paragraphs, lists and code kept). It goes away when you're back on Claude's window, or when you click it.
  Claude's window is the one you typed your prompt in. Linux KDE desktop environment only, like the window tracking.
- **The rest of the time**: she floats, her mane sways and sheds shards, she drifts from one corner to another,
  turns around and cocks her head when your mouse comes near (or, little menace, zaps it with red lightning and a sly grin),
  looks up at the satellite, and falls asleep after 10 quiet minutes.
- **When she sleeps**: she dozes a while, then her mane and her body come apart and all that's left is what she is at
  heart in the show, her green mask and her eyes, floating where she was, eyes shut. Now and then she cracks one open.
  Bring your mouse close (or let Claude start again) and her blue eyes snap open and she comes back together around it.
- **The satellite**: the big sequence, kept for moments that matter. The first time of the day, a little while after
  Claude finishes a long job (8 minutes or more, or 50 actions), or whenever you like from the tray menu.
  The white specks of her mane lift off as a constellation, line up into a road from her fingers to the satellite,
  she coils up, and the red light goes up to it. It answers her, twinkling twice.

![Victory: the key pose, then the laugh and the cut-in](docs/victory.png)

![The satellite: her stars, the road, the red light, the answer](docs/star.png)

### She gets around

- **She sits on your windows**: perched on the top edge of a window, legs dangling and kicking one after the other.
  She rides along when you move the window, and falls off when you close, minimize or cover it.
  While Claude works she settles on the window in front if she can.
- **She peeks in from the edges of the screen**: half hidden on the left or right, or hanging upside down from the top.
  She's shy: get your mouse close and she ducks away to another edge.
- **She falls**: stretched, mane blown up, accelerating, then a big squash and a shower of shards when she lands.
  On the way down, a window ledge can catch her.
- **Drop her on a window**: drag her and let go with her hips on a window's top edge, she sits there.
  Let go anywhere else and she falls.
- **Throw her**: held, she swings from your pointer, legs kicking. Let go of her mid-swing and she flies off with it:
  one long streak for two drawings, then she tumbles, her mane and her other minds trailing behind. Into an edge of the
  screen, she crashes (stuck to it for a moment, flattened, and the glass cracks where she hit it) and bounces off. On a
  window, she catches the ledge, or bounces off it and it shakes. Coming down upright, she lands on her feet and skids
  a little; otherwise she slides along the floor and lies there a moment, seeing stars, before she springs back up and
  shakes it off. You can catch her in the air. Once, it rattles her (or she loves it, if she likes you); three times in
  a row, she gets mad, zaps your pointer and won't let you pick her up for a bit.
- **Several screens**: when your pointer stays on another screen for a few seconds, she follows you. If it's right next
  to hers, she crouches, jumps through the edge and comes out of a tear on the other side; otherwise she teleports
  there. Thrown at a screen next door, she goes over to it. When Claude needs you or a reminder comes due, she comes to
  the screen you're on. Her menu › **Screen** to pick one, or untick *Follow me across screens*.
- **She possesses your windows**, like in the show where she slips into bodies and systems: now and then she dives
  into the window she's sitting on. Red lightning races round its frame, slices of it glitch, and the window looks
  at you with her eyes and her zigzag grin, more eyes opening all over it, every pupil on your pointer, and she laughs.
  Then she comes out of another window. Nothing is drawn over the windows in front of it, and the window's contents
  are never read: it's just drawn over, for two seconds. If it bothers you, untick *Possess my windows* in the tray menu.
- **She feels your PC** (she lives in it, after all): the processor at full tilt for a while, she overheats, fans
  herself and heat comes off her mane. On a laptop: the charger plugged in or out, she feels it; the battery running
  low, she sags and flickers. The network gone, she takes the hit; back, she's glad. A USB stick plugged in, she dives
  into it (by the clock), rummages around and comes back with her verdict. A phone, a controller, a headset or anything
  else plugged in: a bolt toward the clock and a word about it. A game in front of you (Steam, Epic, Riot, Xbox, GOG),
  she says something about it and puts herself away while you play, then comes back to ask if you won. Untick *React
  to my PC* in her menu to stop it.
- **Little flourishes**: a full spin with afterimages, a hop, looking left and right, the cocked head,
  and the other minds in her (her green and red copies) pulling away from her, hanging there, and snapping back in.

![Sitting on a window](docs/sit.png)

![Peeking in from the edges](docs/peek.png)

![Possessing a window: the dive, the hit, the window full of eyes](docs/possess.png)

![Asleep down to her mask, waking up, and put away bottom left](docs/sleep.png)

### She shows you around

**How does it work?** in her menu: she asks what to show you, then takes you there and points at it. Her head snaps
to it, she coils up leaning away, then strikes: her construct arm shoots out at it to twice its length, red lightning
off her fingertip, a reticle slams onto it with two of her eyes opening on its corners, and a close-up of her eyes cuts
in. Then she holds it while she explains, a wire of data running from her finger to it: now and then she jabs at it,
or glances back at you. When she's done, the wire reels back into her finger and the arm snaps back.

![The strike, and the hold while she explains](docs/point.png)

- **Where's my icon?** She goes down by the clock and points at her tray icon, or at the **^** when Windows hides it.
- **Where's Claude?** She points at Claude's window: the one you typed your last prompt in.
- **Claude's folder**: she opens `~/.claude` in Explorer with `settings.json` selected, points at the window, and
  explains what her hook in there is and how to take it out.
- **Plug me into Claude**: her hooks in one click. It's also her welcome the first time she starts. Next to it,
  **Free with Ollama** runs Claude Code (or Codex) through Ollama for you: her hooks go in, Ollama gets installed if it
  isn't, and a window opens on `ollama launch claude`, where you pick a model.
- **Talk to me**: see "Talk to her" below.

She pulls faces while she talks: eight expressions, all frames of her from the show (watching, turned away, the fang
grin, eyes gone round, looking right at you, laughing with her mouth wide open, all her eyes at once, the zigzag grin).
Each message picks the one that fits, and her portrait glitches from one face to the next.

![Pointing at Claude's window during a permission prompt, and at her tray icon](docs/guide.png)

![Her eight faces](docs/faces.png)

### Her mission report

**Mission report** in her menu: a card of what Claude got through today, made to be screenshotted. Tasks finished in
big, then actions, files changed and errors, the longest mission and its project, prompts, approvals and projects. The
numbers count up. **Copy image** puts a picture of the card on your clipboard, on its own dark plate, ready to paste
anywhere. In the evening (after 6 pm), after a real day's work (3 tasks or more), she brings it to you once, on her
own. The demo doesn't count, and it stays on your PC, one day at a time.

### Talk to her

**Talk to her** in her menu (or the **Talk to me** button when you click her and nothing's going on): you type in her
panel and she answers in character. She knows what Claude is doing and what it got done today. She answers in writing,
in her own language. Enter sends, Esc closes.

The first time, she sets it up with you, with buttons, no terminal:

- **On my PC** (free, nothing leaves your machine): You need to install [Ollama](https://ollama.com), wakes it up
  and downloads a model while a bar fills up: gemma3 (3.3 GB, better in languages other than English) or llama3.2 
  (2 GB, for smaller PCs). On a tiny model (1B and under) she warns you it may talk nonsense and offers a better one.
  **How download Ollama?** You need to Install Ollama via terminal:

    • Arch Linux:
    ```txt
      sudo pacman -S ollama
    ```
    > (for NVIDIA GPU: sudo pacman -S ollama-cuda)  
    > (for AMD GPU:    sudo pacman -S ollama-rocm)

    • Ubuntu / Debian / Fedora / Others:
    ```txt
      curl -fsSL https://ollama.com/install.sh | sh
    ```
    • After installation, enable and start the service:
    ```txt
      sudo systemctl enable --now ollama
    ```
    • Then retry in the app.

  Signed in to Ollama? She also offers its free cloud models (`beam:cloud` today): nothing to download, much bigger
  than what fits on a PC, but your messages go through Ollama's servers. Not signed in, her menu › **AI model** has
  **Sign in to Ollama (free cloud models)…**. If a cloud model stops answering (signed out, out of free use), she
  goes back to a model on your PC.
- **Online, no account**: Pollinations, nothing to set up.
- **I have a key**: Groq or Gemini (both have a free tier), OpenRouter, OpenAI, Mistral or DeepSeek. You paste your
  key in her panel and she checks it. It's kept on your PC, and only ever sent to that service.

Her menu › **AI model** lets you switch later: **Set it up with her…**, or straight to a service and a model, LM Studio
(`:1234`), llama.cpp or vLLM (`:8080`), any OpenAI-compatible server (**API key or address…**), or **Claude Code**
itself: your messages go to `claude -p` in the folder you pick, continuing one conversation, and her hooks show what it
does. In that last one, permission mode `default` only lets it read (nobody is there to say yes); `acceptEdits` lets it
edit files without asking. **Forget our conversations** clears what she remembers of your chats.

**It's AI.** Her replies are written by the model, not by the show's writers: it's a fan version of her, and the chat
panel says so every time.

**What she can do on your PC**, 
<details>
<summary>when you ask her in the chat:</summary>

- **Open an app or a game**: anything in your Start menu (Store apps like Spotify included), your Steam and Epic
  games ("open Spotify", "launch Brawlhalla"). Named in your own words, it opens right away; if only her AI came up
  with it, you get a button first.
- **Your folders and your desktop**: "open my downloads", "open File Explorer", "open the recycle bin", or a file,
  folder or shortcut on your desktop, by its name. Anything that would run a program or a script (.sh, .bin, .exe)
  always goes behind a button.
- **Finding your files** ("find my resume", "where's my After Effects project?", "find my last video and open the
  folder"): by name or by kind of file (an After Effects project is a .aep), across your whole user folder, by name and by
  what's in them (with KDE baloo' search index), with buttons to open what she found or show its folder. Nothing leaves
  your PC.
- **Searching the web** ("search the weather in Paris on Google") and **taking a screenshot** ("take a screenshot":
  without her in it, saved in Pictures › Screenshots). She knows the date and time, too.
- **A Roblox game by its name** ("start Steal a Brainrot on Roblox", "in my roblox play grow a garden"): she finds
  it on Roblox and drops you straight into it (or opens its page if Roblox isn't installed).
- **Music**: "pause", "next", "louder", "mute"… press the media keys, so it works with Spotify and most players, right
  as you send it. "Play Bohemian Rhapsody" or "put some Daft Punk on YouTube" opens the right video on YouTube,
  straight away (not a search). "Play whatever you want": she picks. "Put Daft Punk on Spotify" opens Spotify on a
  search for it.
- **A website**: always behind a button showing where it goes.
- **Close an app** ("close AM Music", "can you shut Discord down?"): a button with the app's name, and nothing happens
  until you click it. She closes (with KDE helpers) it the way its own close button does, so it can still ask you to save.
  If it only hid in the tray, she offers **Force quit**, again only on your click (unsaved work is lost then). 
  She never closes Linux' own pieces, Claude, Ollama or herself.
- **Reminders** ("remind me in 20 minutes to take out the laundry", "remind me tomorrow at 9 to call the garage"): the
  time and the text are read straight off your message, even on a tiny model, and a **Cancel** button shows under her
  answer. Without a time, she asks when. When it's due, she comes and finds you (on the screen you're on, even put
  away) with **Done** and **10 more min**. If she was off at the time, she brings it up when she's back. Her menu ›
  **Reminders** lists them, and each one can be cancelled there.

Nothing else: she doesn't read your files, and only sees your screen when you ask ("look at my screen", "what do you
see?" in her chat: she looks and answers right there, your conversation in mind).

**She looks at your screen**, if you want. Her menu › **Look at my screen**: her eyes go to the window in front, a
scanline sweeps it, and she tells you what she makes of it, her way. **Look at my screen now and then** lets her do it
on her own, every 8 to 15 minutes, when you're there and you've switched windows (off until you tick it). The first
time, she tells you where the picture goes: to her chat's AI. With an AI on your PC, nothing leaves it; with an online
one, the picture goes to that service. She never keeps the picture, and her chat remembers what she said for a while.
It takes a model that can read pictures: gemma3 on your PC, Gemini or OpenAI online (not llama3.2, she'll tell you).

</details>

### Make her yours

Right-click her › **Make her yours…** (or "Make me yours" in her guide), one panel at a time, each one skippable:

- **What she calls you.** She uses it now and then, and comes online with it ("Capri online. Hi, Max.").
- **How she is**, in your words ("more teasing, and talk to me about Night City"): her chat follows it. She stays Capri.
- **Lines of yours**, that she says now and then with hers when you click her. Write `{name}` in one and she puts
  your name there.
- **Things to remember** (your favorite game, your cat, D…): her chat keeps them in mind.

In her chat, "call me Léa" and "remember that my cat is called Neko" work too. All of it stays in her settings on
your PC.

### She gets attached

The more time you spend together, the more she syncs with you: the days you're both there, the time at your PC, your
chats, the work of Claude's she watches, the reminders kept. Each one counts a little a day, so it takes a few weeks to
go all the way. Five stages, **Faint signal**, **Contact**, **In sync**, **Linked** and **Fused**: at each new one, her
other minds come out to look at you and she tells you. It changes what she says when you click her, how her chat talks
to you, what she says after a few days without you. Once she's attached, she's glad when you come back to your PC and
sometimes comes over to your pointer on her own. Where you two stand: at the top of her menu.

**And she gets jealous.** When the window in front of you is another AI (ChatGPT, Gemini, Copilot, Perplexity,
DeepSeek, Grok, Le Chat, Character.AI, Meta AI, Codex, or Claude when she watches Codex), she notices and says so, more
or less nicely depending on where you two stand. If you stay on it, once she's attached, she goes and sits on its
window, glares at you and takes it over, brows down, with a word of hers written across it. Then she sulks: click her
and she turns her back on you (it passes, and talking it over in her chat helps). Her chat also knows which other AIs
you used today. To spot them, the title of the window in front is checked against that list of names, on your PC: it's
never kept or sent anywhere, only the name it matched reaches her. Untick *Jealous of other AIs* in her menu to stop it.

**Her chat knows what just happened.** Mad about being thrown, jealous, dizzy or happy: she greets you that way when the
chat opens, and her AI (even a small local model) answers in that mood. Mad or sulking, she stays that way until you say
sorry ("sorry", "my bad"…), or it wears off.

### With the mouse

She only catches the mouse on her actual body (pixel-precise): the rest of the screen works as usual.

- **Click** her: she tells you where Claude is at (nothing going on: a **Talk to me** button, to chat with her).
- **Drag** her: move her around. Let go mid-swing and she flies (see "Throw her").
- **Click** the panel: it closes.
- **Ctrl+Alt+C**: she puts herself away (into her biochip, like in the show) and all that's left of her is her mask,
  eyes shut, in the bottom-left corner. Her eyes only open when Claude needs you. Click the mask (or Ctrl+Alt+C again)
  to bring her back.
- **Her menu**: right-click her (it's also on her tray icon, next to the clock): teleport, look at the satellite, demo,
  how it works, mission report, talk to her, look at your screen, reminders, size, sound, screen (and following you across screens), AI
  model, wander, possess your windows, jealous of other AIs, react to my PC, language, start with Windows, hooks. At the very top:
  where you two stand.

She speaks **French, English, Spanish, Brazilian Portuguese and Russian**, and picks the language of your system on her
own. You can choose another one in her menu.

### Hook her up to Claude Code by hand

Right-click Capri, then **Install Claude Code hooks**. Or from the command line:

```bash
npm run hooks:install
```

This adds a hook to `~/.claude/settings.json` (a backup is written next to it, your existing hooks are kept).
Restart your Claude Code sessions afterwards. To remove it: `npm run hooks:uninstall`.

The hooks run `async`: they never slow Claude down, and when Capri isn't running they do nothing.

### Codex or Antigravity instead of Claude Code

Right-click her › **Watch** › **Codex** or **Antigravity**. She says hi and offers to plug herself in, like she does
for Claude Code. Then:

- **Codex**: restart it and trust her hooks when it asks. They go in `~/.codex/hooks.json`. Her hook for Codex needs
  [Node.js](https://nodejs.org) 20 or newer on your PATH.
- **Antigravity**: start a new conversation. Her hooks go in `~/.gemini/config/hooks.json`.

She follows one of them at a time, the one picked in her menu, and her lines, her guide and her chat use its name.
She only watches: when Codex or Antigravity asks for approval, you still answer it there. From the command line:
`npm run hooks:codex:install` or `npm run hooks:agy:install` (`:uninstall` to remove them), and `npm run test:hooks`
runs the tests of both adapters. **Watch** › **Nothing, just keep me company**: she stops talking about any of them.

### Try it without Claude

```bash
npm run demo
```

Replays a fake session from start to finish (reads, a web fetch, a subagent, writes, a failing test, a permission
prompt, the end), then shows everything she does on her own, a line before each trick: the other minds in her,
zapping your pointer, the whole satellite sequence, possessing a window (a little terminal opens for her, then closes
under her and she falls), sleeping down to her mask, and putting herself away in the bottom-left corner.
It's also in the tray menu, in her language; from the command line it's in English, or add one: `npm run demo -- fr`
(or `es`, `pt`, `ru`).

## Sounds

Every sound is synthesized live (Web Audio), nothing copyrighted ships with the repo.
You can drop your own files in the custom sounds folder (tray › Sound › *Open custom sounds folder*),
named like this (`.mp3`, `.wav`, `.ogg` or `.m4a`):

| File | When |
|---|---|
| `teleport-out` | she vanishes |
| `teleport-in` | she reappears |
| `done` | Claude is done |
| `alert` | Claude is waiting for your permission |
| `error` | a command failed |
| `hello` | a session starts |
| `star` | she looks up at the satellite |
| `land` | she lands after a fall |
| `rise` | the launch into her victory pose, the red light going up |
| `bolt` | her red lightning |
| `charge` | charging up before the red light goes up |
| `possess` | the window she took over laughs |
| `blip` | every syllable while she talks |
| `tick` | a quiet reminder |
| `throw` | she flies off when you throw her |
| `crash` | she slams into something |
| `remind` | a reminder comes due |
| `jealous` | her jealous hiss |

## FAQ

- **windows, Mac?** No installer here(see above).
- **Phone, Android?** No, she needs a desktop.
- **Other assistants?** Claude Code, Codex and Antigravity: her menu › **Watch**. Cursor, Windsurf and Gemini CLI: not yet.
- **Ollama?** Two ways. Claude Code running on a local model through Ollama (`ollama launch claude`): she sees it like
  any Claude Code, it's just slower, and her ticker counts the seconds while it thinks. And she can chat with you
  through Ollama herself: see "Talk to her".
- **She barely moves, her intro just fades in and out.** Windows has its animations turned off (Settings ›
  Accessibility › Visual effects › Animation effects), and she follows it. Her menu › **Animations** › **Full** makes
  her move anyway; the first time, she asks.
- **A black screen behind her.** Some PCs show her see-through window black (often NVIDIA cards with FXAA, MFAA or
  HDR on; other overlay apps like Desktop Mate do it too there). Right-click her, or her icon by the clock › **Display**
  › **OpenGL**: she restarts drawn another way. Still black? **Without the graphics card**, which costs a bit more CPU.
  Turning off FXAA and MFAA in the NVIDIA Control Panel can fix it as well.
- **Can I turn her off?** Ctrl+Alt+C puts her away, **Quit** in her menu closes her. Claude Code works exactly the same
  without her.
- **She only floats around and says idle things.** That's normal until Claude Code does something. If it never reacts,
  check her menu says "Claude Code hooks: installed", then close Claude Code completely and open it again.

## Is it safe?

- All of the code is right here. The installer is built from it with `npm run dist`; you can build your own.
- Nothing leaves your PC (see below): she only talks to Claude Code through a hook on `127.0.0.1`.
- What she changes on your system: the hook in `~/.claude/settings.json` (a backup is written first, and you can remove
  it from her menu), and a startup entry only if you tick "run with startup". She uninstalls like any AppImage.

<details>
<summary>What leaves your machine</summary>

Nothing. The hook only keeps what the display needs (tool name, file path, command, the start of your prompt,
Claude's last message up to 6,000 characters so she can show it to you, all truncated) and sends it to `127.0.0.1` only.
Your file contents are never sent: for a write, only its size goes through.

Her chat goes to Ollama on your PC (`127.0.0.1:11434`, or `OLLAMA_HOST`) with what she knows of the moment (the
project's name, Claude's last action, today's counts). On one of Ollama's cloud models (the ones ending in `:cloud`),
Ollama sends it on to its servers, and her chat says "online AI" instead of "local AI". Her mission log stays in her own storage on your PC, like your
reminders and where you two stand.

The title of the window in front of you is only checked, on your PC, against a list of AI names (for her jealousy):
it's never kept or sent anywhere.

When she looks at your screen (only when you ask, or if you ticked *Look at my screen now and then*), a picture of the
screen goes to her chat's AI: on your PC with Ollama (a local model), to the online service otherwise. It's never written to disk.
</details>

## Art direction

The goal: she should feel like she stepped out of the anime, not like a widget.

- **Cel animation**: her body is redrawn 12 times a second ("on twos") like anime, 24 during teleports.
  Every drawing has a slight *boil* (the wobble of a line redrawn by hand).
- **Frame by frame, pose to pose**: nothing is tweened. Each move is an exposure sheet (`acting.js`):
  key drawings held for a few frames, an anticipation the other way, a smear frame with multiples of
  the head, an overshoot, holds. Her idle float is four drawings, not a sine wave.
- **She acts with her head and her mane**, like in the show: the cocked head, the shards bristling or
  blowing wide, the manic laugh with the head shaking on every drawing, the slump when she sleeps.
  The cut-out is rigged so her head tilts around the neck, her mane flares unevenly around a rigid face,
  and her thighs fold (foreshortened, seen from the front) so she can sit with her lower legs swinging.
- **Squash and stretch, afterimages**: the flat cut-out squashes to a sliver to turn around, stretches when
  she falls, flattens when she lands, and splits into green and red copies (the other minds in her) when she spins or laughs.
- **The satellite**, after the season's ending, where she points at the light in the sky and wonders if they
  could make it up there: a point of light crosses the top of the screen, slowly. Most of the time she just looks,
  reaches, it twinkles, she sighs. The first time of the day, and a little while after a long Claude job, it's the
  whole sequence, in five beats (and nothing distracts her meanwhile, not even your pointer):
  1. **Hush**: she freezes, and the white specks of her mane lift off into a constellation over her.
  2. **The reach**: she reaches out (the drawings bunch up as the hand gets there) and her stars line up into a road
     from her fingertips to the satellite.
  3. **Anticipation**: she coils up, the arm pulls back a little, sparks crawl in her hand, cut-in on her eyes.
  4. **The red light goes up**: a heavy tapering bolt races up in three drawings, the first one in negative (an impact
     frame), the stars light up as it passes, speed lines on the satellite, and she's lifted with it.
  5. **The answer**: the bolt snaps and the pieces fall. A beat of silence, then the satellite twinkles twice.
     Her stars come home, her mane flares bright for a moment, and her hand drops with a sigh.
- **Her arms grow when she aims**: anime exaggeration, or a raised arm would get lost in her mane. It stretches
  along its length only (it stays as thin) and no longer gets bent by the head and the mane.
- **Both arms match**: the cut-out had one arm reaching and one hanging. The hanging one is removed
  (`tools/build-sprite.py`) and the shader draws the reaching arm mirrored in its place, so both hands are the
  same claws and both arms can act. Where an arm crosses her body or her mane it gets a violet line, so it reads.
- **Her texture**: the red mane is pushed back to the show's hot red and covered in twinkling white specks.
  Shards come loose from it and drift away.
- **The violet offset**: like in the anime, a misregistered violet copy under her, under the panel, under the shards.
- **"Relic" glitch**: shifted horizontal slices and RGB split, in the spirit of Johnny Silverhand's appearances.
- **Teleport**: charge, shards, collapse into a line, and where she was, a black slit with a red line in it,
  like in the show. A red column of light to the sky, a bolt to the destination, her pieces (mane shards and the
  green stars of her eyes) spiralling back in, back with two *impact frames*.
- **Her intro**: a close-up of her, cut out so your desktop shows around her mane (`tools/build-intro.py`), in six
  drawings swapped like cels (at rest, her mouth ajar, half open and wide open for "hi", her hand tilted one way and
  the other for the wave, on threes), and everything else is animation on top: impact frames (her as a flat white then ink silhouette), an RGB split that
  settles, screen shake, the line boiling on twos, her eyes redrawn over the picture's so they can look around and
  blink, the camera creeping in, the tag slamming on. Never a straight edge of the picture on screen: it shows
  through jagged cuts that move (her arms from the sides in, then breaking off from the hands in, then just her
  head for the dive, with afterimages and her zigzag).
- **Cut-ins**: close-ups of her taken from the show, pushed in, with speed lines: her grin or her laugh after a
  finished job, all her eyes when Claude is waiting on you, her eyes right before the red light, her sideways look
  after zapping your pointer. Her face in the panel changes with what she's saying, too.
- **Her mask**: a vector drawing after the show (and the "Capri Wink Face"), on its own small canvas, only redrawn
  while on screen: the green slab of a face, the hooked spike, the white fang, the blue almond eyes,
  and the eyes shut as chevrons while she sleeps.
- **Type**: Chakra Petch (bevelled cuts, like her shards) + JetBrains Mono for data.

If desktop is set to "Show animations: off", she sticks to fades.

## How it's built
<details>
<summary>for developers</summary>

```
hooks/                      run by the assistant she watches; they never get in its way
  capri-hook.js             Claude Code: reads the event on stdin, posts it to the app
  capri-codex-hook.js       Codex: its hook events translated into her vocabulary
  capri-agy-hook.js         Antigravity: the same, plus the JSON reply it expects

scripts/
  install-hooks.js          adds / removes her hook in ~/.claude/settings.json
  install-codex-hooks.js    the same in ~/.codex/hooks.json
  install-hooks-agy.js      the same in ~/.gemini/config/hooks.json
  demo.js, demo-sequence.js a fake session in her language, then the showcase
  bench-idle.js             CPU / RSS / rAF / move latency, read from /proc
  smoke-test.js             the packaged app's settings, exercised as a person would
  x11-probe.js              the X11 backend against a real X server (Xvfb + openbox)
  updater-smoke.js          two test builds and a loopback update feed
  draft-release.js          the draft release, its assets and their update metadata
  agent-spike/              the utilityProcess measurement behind

tools/                      Python + Pillow, only when you change her art
  build-sprite.py           rebuilds the sprite from the original cut-out
  build-cutins.py           cuts the cut-ins and her faces out of frames of the show
  build-intro.py            cuts her intro's close-ups out of their background
  build-poses.py            keys, recolours and scales her pose drawings

src/main/                   Electron, in four layers: app -> features -> core,
                            and everything native behind platform/
  main.js                   the composition root: assembly and life cycle, nothing else
  core/                     pure: no Electron, no desktop, tested with plain objects
    env.js                  the environment as facts — the only place these variables are read
    geometry.js             the three coordinate spaces: global DIP, X pixels, overlay-local
    ports.js                the vocabulary: DesktopShell, WindowsFrame, Capabilities, Clock
    config.js               the config repository: defaults, atomic write, save / commit
    store.js                the reactive store (config / session / ui slices)
    validate.js             the schema kit every trust boundary speaks
    supervisor.js           one component's life cycle: start, fail, backoff, retry, stop
    secrets.js              API keys sealed through the session keyring, never in plain text
    availability.js         what she can do right now: the report gated by the agent's
    log.js                  a logger that stamps every line with its scope
    views/                  pure projections: the tray menu, the settings, the renderer config
  app/                      Electron adapters and wiring
    desktop.js              the shell, the overlay, the screens and the work areas, assembled
    overlay-window.js       Capri window: placement confirmed, input strategy, keyboard, rearm
    agent-launcher.js       the one place the agent's process is created (utilityProcess)
    ipc/registry.js         the one place ipcMain is touched: the sender's role and the schema
    ipc/channels/           every channel as a declaration (overlay, chat, look, apps, ...)
    ipc/handlers.js         the handler bodies, wired only through the registry
    host.js                 what the windows are told, and what their actions do
    features.js             the feature factories, assembled and handed their world
    tray.js                 the tray icon and its menu (the template is core/views/tray.js)
    hotkeys.js              Ctrl+Alt+C: the platform owns it, or Electron stands in
    power.js                screen locked / asleep: the agent's lock facts and powerMonitor
    capturer.js             desktopCapturer: the last method of the screenshot stack
    protocol.js             the Capri:// scheme: Capri files, and your sound overrides
    render.js               how her window is drawn: auto, OpenGL, or without the graphics card
    memory.js               Capri chat memory across restarts
    debug.js, profiler.js   the --dev HTTP routes; what main counts under --profile
    demo.js, smoke.js       the demo playback; the --smoke-test run
  features/                 her services, on the shell port and the store
    bridge/                 the local HTTP bridge the hooks post to (supervised, retried)
    chat/                   Capri conversation, its memory, the model catalog and its fallbacks
    look/                   a picture of the screen, what her AI says about it, the CPU share
    apps/                   opening and closing things, the launchables, media, file search
    setup/                  getting her chat going: Ollama, a model, a key or an address
    settings/               what the settings window may change, checked and saved strictly
    updates/                what a status change tells the window, the menu and her
  platform/                 everything native, behind one port (DesktopShell)
    shell/agent-shell.js    the port over the agent's wire: pending requests, replay, health
    shell/frames.js         the desktop as WindowsFrame, and the renderer's projection of it
    shell/state.js          what the host wants, said again on every restart
    shell/work-area.js      the usable area per display: the platform knows the panels
    input/                  how her window takes the mouse: toggle (Wayland), XShape, passthrough
    agent/                  a separate process: one wire, one backend, typed failures
      agent-main.js         its entry: hello -> backend -> ready, coalesced events, a beat
      protocol.js           the envelope, the catalog, one validation path in both directions
      backends/index.js     which backend serves these facts (kwin / x11 / generic)
      backends/*/geometry.js  the coordinate boundary: the watcher's pixels -> global DIPs
      backends/kwin/        Plasma 6 on Wayland / XWayland
        script/capri-windows.qml  inside KWin: every window, the pointer, the shortcut, her place
        bridge.js           the session bus, the script's life, the polls and their answers
        loader.js           the script written where KWin can read it, by its build hash
        mailbox.js          the commands the script collects on its next Poll
        payload.js          the script's JSON as a snapshot (pure, tested on recordings)
      backends/x11/         a real X11 session
        watch.js            the poll loop; ewmh.js parses the tools, native.js reads libX11
        shape.js            the overlay's exact input shape (XShape ShapeInput, through koffi)
      backends/generic/     what this desktop cannot do is simply absent
      lib/dbus-mini.js      a minimal session-bus client, no dependencies
      services/             OS services, the same whatever the backend
        desktop-entries.js  the installed apps, from their .desktop files
        apps.js             the open apps and closing one (never the desktop's own)
        games.js            which game is in front, and the games in Steam's library
        devices.js          removable drives and what you plugged in (/sys, /proc)
        files.js, baloo.js  finding your files: the index first, a bounded walk otherwise
        media.js            the player over MPRIS, the volume over PipeWire / PulseAudio
        screenshot.js       spectacle, or the portal over D-Bus
        screensaver.js      the screen lock, as the session's screensaver says it
        terminal.js         a command in a terminal window of its own
      transport/            the pipe: a utility process's port, a fork channel, memory (tests)
  llm.js                    who she talks with: Ollama, any OpenAI-compatible server, Claude Code
  ollama.js                 the local model through Ollama, or one of its cloud models
  assistants.js             the assistant she watches, and where its hooks live
  apps.js, launch.js        closing an app; opening one, a game, a file, a site, your music
  files.js                  what she found and what she may open; screenshots kept with your pictures
  setup.js                  Ollama woken up, a model fetched, an assistant run through it
  updates.js                the update controller: check, download, install after a confirmation
  settings-window.js        her settings window: an ordinary window, apart from the overlay
  settings-patch.js         what it may change, checked key by key; settings-view.js binds the labels
  lang.js, labels.js        which of her languages she speaks, and everything she says in them
  power.js                  away and back: asleep, locked, and the unlock signal that was missed

src/renderer/js/
  app.js                    boot: what is loaded, and what is wired to what
  sprite.js                 WebGL shader: head tilt, mane flare, sitting, smears, afterimages,
                            colours, glitch — and her pose drawings (POSES), swapped in whole
  acting.js                 the exposure sheets: every move, drawing by drawing
  capri.js                  the character: stances, teleport, sitting, peeking, falling, thrown,
                            lounging, other screens, sleep
  fx.js                     shards, light columns, bolts, glyphs, speed lines, shockwaves, the
                            satellite and the red light, possessed windows, the cut-ins, her intro
  panel.js                  the "transmission" panel, her faces, and the ticker
  guide.js                  her guide: the tutorials, going to things and pointing at them
  brain.js                  turns the assistant's events into lines and actions
  mission.js                today's mission log, for her report card
  chat.js                   talking to her: the conversation, who she is, her answers coming in
  reminders.js              reminders: reading them off your message, keeping them, when they come due
  bond.js                   how close she is to you, growing over time, and her jealousy of other AIs
  initiative.js             how much she speaks up on her own, and what she said lately
  pause.js                  your screen locked or the computer asleep: what stops, what is kept
  look.js                   she looks at your screen: asking first, the scan, what her AI says
  pc.js                     your PC as she feels it: the processor, battery, network, USB sticks, games
  custom.js                 making her yours: what she calls you, her persona, your lines, memories
  setup.js                  setting up her chat with buttons, in her panel
  settings.js               the settings window's page
  lines.js                  what she says (FR / EN / ES / PT / RU)
  chip.js                   her mask: while she sleeps, and bottom left when you put her away
  voice.js                  the sounds
  util.js                   frameIn (a drawing, not every refresh), tween, easing, reduced motion

tests/                      node --test: no Electron and no desktop needed
  arch/                     the layer rules as a ratchet — debt.json may only shrink
  contract/                 one set of checks every shell and every pipe must pass
  golden/                   answers pinned before a rewrite, so behaviour cannot drift
  fakes/                    the bus, the clock, the shell, Electron, the recorded X output

docs/
  renderer-contract-rus.md  what main sends the overlay, pinned against the code
  adding-a-backend-rus.md   how to add a backend, and when you should not
```

To hack on it: `npm run dev` turns on debug routes on the bridge (`/debug/capture` saves a frame of the window to `captures/`,
`/debug/testwin` opens test windows she can sit on, one per name, `/debug/mouse` moves and clicks a stand-in pointer
over Capri's window, without touching the real one, `/debug/type` types in her chat, `/debug/menu` lists her menu and
can click an item of it).
`npm run dist` builds the Linux installer in `dist/`.
</details>

## Credits and rights

* [mochiiwoffy](https://github.com/mochiiwuff/) — author of the original [Windows version](https://github.com/mochiiwuff/capri-desktop).
* [Libes6](https://github.com/Libes6/) — developer of the [Multiplatform fork](https://github.com/Libes6/capri-desktop).
* The Muse & Construct: Capri — for breaking into our desktops, glitching under XWayland, the heap of errors under Wayland, and keeping us company while Claude Code does the heavy lifting.

Capri / Project Capricorn, Cyberpunk and Cyberpunk: Edgerunners belong to CD PROJEKT RED, Studio Trigger and Netflix.
This is a non-commercial fan project with no affiliation. The character images in `assets/capri/` come from frames of
the show, a fan-made cut-out and fan art (her intro's close-ups); they are **not** covered by the code's license.
If a rights holder wants them removed, open an issue.

**License: free, never for sale.** The code is under the [PolyForm Noncommercial License 1.0.0](LICENSE): you can use
her, change her and share what you made, for free. Selling Capri, or anything made from her code (keys, subscriptions,
paid access, paid orders), is not allowed. Versions up to 0.4.3 were under the MIT License.

> Note: This repository is based on version v.0.4.4 of the original project.

Fonts: Chakra Petch and JetBrains Mono, under the SIL Open Font License, via Fontsource.
