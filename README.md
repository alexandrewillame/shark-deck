<p align="center"><img src="docs/media/hero.webp" alt="Shark Deck: a mouse's DPI stages and a keyboard's per-key lighting" width="100%"></p>

<p align="center">
  <a href="https://github.com/alexandrewillame/shark-deck/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/alexandrewillame/shark-deck?label=download"></a>
  <a href="https://github.com/alexandrewillame/shark-deck/actions/workflows/build.yml"><img alt="Build" src="https://github.com/alexandrewillame/shark-deck/actions/workflows/build.yml/badge.svg"></a>
  <img alt="Windows, macOS and Linux" src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-0a0c10">
  <a href="https://alexandrewillame.github.io/shark-deck/"><img alt="Also runs in the browser, over WebHID" src="https://img.shields.io/badge/browser-WebHID-0bb6a8"></a>
  <img alt="Works offline, no telemetry" src="https://img.shields.io/badge/network-none%2C%20no%20telemetry-6d5cff">
  <a href="LICENSE"><img alt="License: GPL-3.0-or-later" src="https://img.shields.io/badge/license-GPL--3.0--or--later-blue"></a>
</p>

# Shark Deck

One open-source app to configure Attack Shark mice and keyboards: DPI, buttons,
lighting, Hall-effect actuation, macros and per-game profiles. No account, no
telemetry, and it works offline.

**[Open it in your browser](https://alexandrewillame.github.io/shark-deck/)** ·
[Download for Windows, macOS and Linux](https://github.com/alexandrewillame/shark-deck/releases/latest) ·
[Report a problem](https://github.com/alexandrewillame/shark-deck/issues)

## Supported devices

| | Keyboards | Mice |
|---|---|---|
| 🟢 **Tested** | R85 HE, R98 HE | V8, X8 PRO, R11 ULTRA |
| 🟡 **Should work** | [about 75 more](docs/devices/attack-shark-lineup.md#keyboards) | X11, X11 SE, X11 ULTRA, X8 SE, X6, X3, X3 PRO, V6, R1, R2, R3, R5 ULTRA, R6, R8, F1 AIR |
| 🟠 **Partly supported** | [3](docs/devices/attack-shark-lineup.md#keyboards) | X8 ULTRA / ULTIMATE, V5, V2 AIR, RS3 / RS6 ULTRA, MEGA B2, R5 TURBO |
| ⚪ **Recognised only** | [1](docs/devices/attack-shark-lineup.md#keyboards) | X1, X3 MAX, X8 PLUS, X11 PRO, V3, G3 and [more](docs/devices/attack-shark-lineup.md#mice) |

**Every model, with its sensor, DPI range and connections: [the full list](docs/devices/attack-shark-lineup.md).**

**Your device is not listed, or only partly supported?** Its Device tab in
Shark Deck starts the
[device report tool](docs/devices/attack-shark-lineup.md#missing-a-device) for
it; or run the tool yourself. Then attach the file it saves to a
[new device request](https://github.com/alexandrewillame/shark-deck/issues/new?template=new-device.yml).
That report is what we add devices from.

## Use it in your browser

[alexandrewillame.github.io/shark-deck](https://alexandrewillame.github.io/shark-deck/)
is the same app with nothing to install. Open it in Chrome, Edge or Opera on a
computer, click **Connect a device** and pick your mouse or keyboard. Limitations:
per-game switching, the tray icon and some mice (X11, X11 SE, X8 PRO, X8 SE, X6, X3,
V6 and R1) need the desktop app, and Firefox and Safari cannot reach USB devices
([details](docs/platform-support.md#browser-edition-webhid)).

## Walkthrough

**Mouse:** DPI, polling rate, sensor settings, angle mode, buttons, macros, lighting.

<p align="center"><img src="docs/media/walkthrough/tour-1-mouse.webp" alt="Shark Deck walkthrough: mouse" width="800"></p>

**Keyboard:** Hall-effect actuation with live key travel, rapid trigger, macros, RGB lighting.

<p align="center"><img src="docs/media/walkthrough/tour-2-keyboard.webp" alt="Shark Deck walkthrough: keyboard" width="800"></p>

**Per-game auto-switching:** start a game and the mouse and keyboard both move to its profile; close it and they move back.

<p align="center"><img src="docs/media/walkthrough/tour-3-auto-switch.webp" alt="Shark Deck walkthrough: per-game auto-switching" width="800"></p>

| DPI & polling rate | Sensor & angle mode | Button remapping |
|---|---|---|
| ![](docs/media/screens/02-mouse-dpi-polling-sensor.png) | ![](docs/media/screens/13-mouse-sensor-angle-mode.png) | ![](docs/media/screens/03-mouse-button-remap.png) |
| **Live key travel & rapid trigger** | **Lighting effects** | **Per-key RGB** |
| ![](docs/media/screens/14-keyboard-key-travel.png) | ![](docs/media/screens/05-keyboard-lighting-effects.png) | ![](docs/media/screens/06-keyboard-per-key-rgb.png) |
| **Macro editor** | **Per-game auto-switching** | **Light theme** |
| ![](docs/media/screens/08-macro-editor.png) | ![](docs/media/screens/09-auto-profile-switching.png) | ![](docs/media/screens/11-light-theme.png) |

## Build from source

```bash
cd app
npm install
npm run dev       # the desktop app, with hot reload
npm run dev:web   # the browser edition, on http://127.0.0.1:5174
npm run dist      # this computer's installers, in dist/
```

Node 24 (22.22 or later works). Each OS builds its own installers. More in
[`app/README.md`](app/README.md) (architecture, every build target),
[`docs/protocol/`](docs/protocol/README.md) (the wire protocols) and
[`docs/platform-support.md`](docs/platform-support.md) (what each OS needs).

## License

Copyright © 2026 Alexandre Willame. Shark Deck is free software under the
[GNU General Public License, version 3 or later](LICENSE), with no warranty.
