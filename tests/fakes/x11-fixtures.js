'use strict';

// Recorded xprop/xwininfo output (x11-utils 7.7, a reparenting EWMH window manager) and the
// display facts the conversion is pinned by. Shared by the agent x11 backend tests; the legacy
// tests keep their own copy until the legacy watcher is removed (S4-T7).

const ROOT = `_NET_ACTIVE_WINDOW(WINDOW): window id # 0x3a00007
_NET_CLIENT_LIST_STACKING(WINDOW): window id # 0x1a00003, 0x1e00004, 0x2c00001, 0x2400006, 0x3a00007, 0x4400002
_NET_CURRENT_DESKTOP(CARDINAL) = 1
`;

const TREE = `
xwininfo: Window id: 0x1e3 (the root window) (has no name)

  Root window id: 0x1e3 (the root window) (has no name)
  Parent window id: 0x0 (none)
     9 children:
     0x1a00003 "Desktop": ("desktop_window" "Nautilus")  1920x1080+0+0  +0+0
     0x1c0000a (has no name): ()  1920x1080+0+0  +0+0
        1 child:
        0x1e00004 "dev@box: ~/capri": ("gnome-terminal-server" "Gnome-terminal")  800x600+1+37  +101+87
     0x2c00001 "Top Bar": ("panel" "Panel")  1920x32+0+0  +0+0
     0x1c0000c (has no name): ()  1022x768+300+200  +300+200
        1 child:
        0x2400006 "Hidden: (one) 640x480+5+5  +1+1": ("x" "X")  1000x700+11+57  +311+257
     0x3a00007 "Firefox: x 10x10+0+0": ("Navigator" "firefox")  2000x1200+-40+-30  +-40+-30
     0x4400002 "Capri": ("capri-desktop" "capri-desktop")  1920x1048+0+32  +0+32
     0x5000001 "tooltip": ()  120x30+50+50  +50+50
`;

const PROPS = {
  0x1a00003: `_NET_WM_WINDOW_TYPE(ATOM) = _NET_WM_WINDOW_TYPE_DESKTOP
_NET_WM_STATE(ATOM) =
_NET_WM_DESKTOP(CARDINAL) = 4294967295
_NET_FRAME_EXTENTS:  not found.
_GTK_FRAME_EXTENTS:  not found.
_NET_WM_PID(CARDINAL) = 900`,
  0x1e00004: `_NET_WM_WINDOW_TYPE(ATOM) = _NET_WM_WINDOW_TYPE_NORMAL
_NET_WM_STATE(ATOM) = _NET_WM_STATE_FOCUSED
_NET_WM_DESKTOP(CARDINAL) = 1
_NET_FRAME_EXTENTS(CARDINAL) = 1, 1, 37, 1
_GTK_FRAME_EXTENTS:  not found.
_NET_WM_PID(CARDINAL) = 1200`,
  0x2c00001: `_NET_WM_WINDOW_TYPE(ATOM) = _NET_WM_WINDOW_TYPE_DOCK
_NET_WM_STATE(ATOM) = _NET_WM_STATE_STICKY, _NET_WM_STATE_SKIP_TASKBAR
_NET_WM_DESKTOP(CARDINAL) = 4294967295
_NET_FRAME_EXTENTS:  not found.
_GTK_FRAME_EXTENTS:  not found.
_NET_WM_PID(CARDINAL) = 950`,
  0x2400006: `_NET_WM_WINDOW_TYPE(ATOM) = _NET_WM_WINDOW_TYPE_NORMAL
_NET_WM_STATE(ATOM) = _NET_WM_STATE_HIDDEN
_NET_WM_DESKTOP(CARDINAL) = 1
_NET_FRAME_EXTENTS(CARDINAL) = 11, 11, 57, 11
_GTK_FRAME_EXTENTS:  not found.
_NET_WM_PID(CARDINAL) = 1300`,
  0x3a00007: `_NET_WM_WINDOW_TYPE(ATOM) = _NET_WM_WINDOW_TYPE_NORMAL
_NET_WM_STATE(ATOM) = _NET_WM_STATE_MAXIMIZED_VERT, _NET_WM_STATE_MAXIMIZED_HORZ, _NET_WM_STATE_FOCUSED
_NET_WM_DESKTOP(CARDINAL) = 1
_NET_FRAME_EXTENTS(CARDINAL) = 0, 0, 0, 0
_GTK_FRAME_EXTENTS(CARDINAL) = 40, 40, 30, 90
_NET_WM_PID(CARDINAL) = 1400`,
  0x4400002: `_NET_WM_WINDOW_TYPE(ATOM) = _NET_WM_WINDOW_TYPE_NORMAL
_NET_WM_STATE(ATOM) = _NET_WM_STATE_ABOVE, _NET_WM_STATE_SKIP_TASKBAR
_NET_WM_DESKTOP(CARDINAL) = 1
_NET_FRAME_EXTENTS(CARDINAL) = 0, 0, 0, 0
_GTK_FRAME_EXTENTS:  not found.
_NET_WM_PID(CARDINAL) = 4242`,
};

// Two monitors: 1920x1080 at 100 %, then 1280x720 DIP at 150 % (its pixels start at x=2880).
const DISPLAYS = [
  { id: 1, bounds: { x: 0, y: 0, w: 1920, h: 1080 }, workArea: { x: 0, y: 0, w: 1920, h: 1040 }, scale: 1 },
  { id: 2, bounds: { x: 1920, y: 0, w: 1280, h: 720 }, workArea: { x: 1920, y: 0, w: 1280, h: 680 }, scale: 1.5 },
];

// A mutable holder so a test can move a window between polls; both watchers read the same one.
function tools(state) {
  return async (cmd, args) => {
    if (state.error) throw state.error;
    if (cmd === 'xwininfo') return state.tree;
    if (args[0] === '-root') return state.root;
    const text = state.props[parseInt(args[1], 16)];
    if (text == null) throw Object.assign(new Error('BadWindow'), { code: 1 });
    return text;
  };
}

const freshState = () => ({ root: ROOT, tree: TREE, props: { ...PROPS }, error: null });

function infosOf(ewmh, props = PROPS) {
  return new Map(Object.entries(props).map(([id, text]) => [Number(id), ewmh.parseWindow(text)]));
}

module.exports = { ROOT, TREE, PROPS, DISPLAYS, tools, freshState, infosOf };