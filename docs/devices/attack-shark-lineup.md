# Supported devices

[Mice](#mice) · [Keyboards](#keyboards) · [Waiting for a recording](#waiting-for-a-recording) ·
[Not supported](#not-supported) ·
[Missing a device?](#missing-a-device) · [How devices are recognised](#how-devices-are-recognised)

Every Attack Shark mouse and keyboard we know of, and how well Shark Deck
handles it.

| Status | What it means |
|---|---|
| 🟢 **Tested** | Checked on a real unit: settings read, written and read back. |
| 🟡 **Should work** | Fully supported from the protocol documentation, not yet confirmed on a unit. |
| 🟠 **Partial** | Works with part of its settings (the row says which), not yet confirmed on a unit. |
| ⚪ **Recognised** | Shown in Shark Deck, but nothing can be changed yet. |
| 🔴 **Not supported** | Shark Deck cannot configure it. |

Whatever the status, Shark Deck backs a device up before its first change and
reads every change back. Own a 🟡 or 🟠 device? Tell us whether it works:
[open an issue](https://github.com/alexandrewillame/shark-deck/issues/new/choose).

<!-- generated:lineup — `npm run lineup` rewrites this block -->

**At a glance:** 🟢 Tested 5 · 🟡 Should work 93 · 🟠 Partial 10 · ⚪ Recognised 16

## Mice

| Status | Model | Sensor | DPI | Notes |
|---|---|---|---|---|
| 🟢 Tested | R11 ULTRA | PAW3950 | 50–42000 |  |
| 🟢 Tested | V8 | PAW3950 | 50–42000 |  |
| 🟢 Tested | X8 PRO | — | 50–40000 | Through its 8K receiver and on its cable. Through the receiver it cannot report its settings: Shark Deck shows what it last sent. On the cable it reads them — [more](../protocol/mouse-beken.md). |
| 🟡 Should work | F1 AIR | PAW3955 | 50–60000 |  |
| 🟡 Should work | R1 | PAW3311 | 50–18000 | Through its receiver. On its cable it is only shown for now — [more](../protocol/mouse-beken.md). |
| 🟡 Should work | R2 | PAW3950 | 50–42000 |  |
| 🟡 Should work | R3 | PAW3395 | 50–26000 |  |
| 🟡 Should work | R3 | PAW3950 | 50–42000 |  |
| 🟡 Should work | R5 ULTRA | PAW3950 | 100–42000 |  |
| 🟡 Should work | R6 | PAW3950 | 100–42000 |  |
| 🟡 Should work | R8 | PAW3950 | 100–42000 |  |
| 🟡 Should work | V6 | — | 50–25000 | On its cable and through its receiver — [more](../protocol/mouse-beken.md). |
| 🟡 Should work | X11 | — | 50–22000 | On its cable and through its receiver — [more](../protocol/mouse-beken.md). |
| 🟡 Should work | X11 SE | — | 50–24000 | On its cable and through its receiver — [more](../protocol/mouse-beken.md). |
| 🟡 Should work | X11 ULTRA | PAW3950 | 50–42000 |  |
| 🟡 Should work | X3 | — | 50–26000 | On its cable and through its receiver — [more](../protocol/mouse-beken.md). |
| 🟡 Should work | X3 PRO | PAW3395 | 50–26000 |  |
| 🟡 Should work | X6 | — | 50–26000 | On its cable and through its receiver — [more](../protocol/mouse-beken.md). |
| 🟡 Should work | X8 SE | — | 50–25000 | On its cable and through its receiver — [more](../protocol/mouse-beken.md). |
| 🟠 Partial | MEGA B2 | PAW3955 | 50–60000 | Its sensor’s common settings only: its model number is not known yet. |
| 🟠 Partial | R5 TURBO | PAW3955 | 50–60000 | Its sensor’s common settings only: its model number is not known yet. |
| 🟠 Partial | RS3 ULTRA | PAW3955 | 50–52000 | Its sensor’s common settings only: its model number is not known yet. |
| 🟠 Partial | RS6 ULTRA | PAW3955 | 50–52000 | Its sensor’s common settings only: its model number is not known yet. |
| 🟠 Partial | V2 AIR | PAW3955 | 50–60000 | Its sensor’s common settings only: its model number is not known yet. |
| 🟠 Partial | V5 | PAW3950 | 50–42000 | Its sensor’s common settings only: its model number is not known yet. |
| 🟠 Partial | X8 ULTIMATE / X8 ULTRA | PAW3950 | 50–42000 | Its sensor’s common settings only: its model number is not known yet. |
| ⚪ Recognised | F1 | — | — | Beken chip: the settings protocol is not confirmed yet — [why](../protocol/mouse-beken.md). |
| ⚪ Recognised | G3 | — | — | Beken chip: the settings protocol is not confirmed yet — [why](../protocol/mouse-beken.md). |
| ⚪ Recognised | G3 PRO | — | — | Beken chip: the settings protocol is not confirmed yet — [why](../protocol/mouse-beken.md). |
| ⚪ Recognised | M5 ULTRA (Attack Shark or MAMBASNAKE) | — | — | Its USB ids are another brand’s too; shown until one is confirmed. |
| ⚪ Recognised | R1 / X6 / X3 | — | — | Their shared cable: the settings protocol is not confirmed there yet (the R1 through its receiver: above) — [why](../protocol/mouse-beken.md). |
| ⚪ Recognised | R2 (newer chip) | — | — | Its command set has no driver yet. |
| ⚪ Recognised | V3 | — | — | Beken chip: the settings protocol is not confirmed yet — [why](../protocol/mouse-beken.md). |
| ⚪ Recognised | V3 PRO | — | — | Beken chip: the settings protocol is not confirmed yet — [why](../protocol/mouse-beken.md). |
| ⚪ Recognised | V5 SE | — | — | Beken chip: the settings protocol is not confirmed yet — [why](../protocol/mouse-beken.md). |
| ⚪ Recognised | X1 | — | — | Beken chip: the settings protocol is not confirmed yet — [why](../protocol/mouse-beken.md). |
| ⚪ Recognised | X11 PRO | — | — | Beken chip: the settings protocol is not confirmed yet — [why](../protocol/mouse-beken.md). |
| ⚪ Recognised | X11 PRO V2 | — | — | Beken chip: the settings protocol is not confirmed yet — [why](../protocol/mouse-beken.md). |
| ⚪ Recognised | X3 MAX | — | — | Beken chip: the settings protocol is not confirmed yet — [why](../protocol/mouse-beken.md). |
| ⚪ Recognised | X3 PRO (first revision) | — | — | Beken chip: the settings protocol is not confirmed yet — [why](../protocol/mouse-beken.md). |
| ⚪ Recognised | X8 PLUS | — | — | Beken chip: the settings protocol is not confirmed yet — [why](../protocol/mouse-beken.md). |

## Keyboards

One row per firmware model id: a name can cover several versions (wired or wireless, Hall effect or mechanical), and Shark Deck tells them apart when the keyboard connects.

| Status | Model | Model id | Switches | Wireless | Notes |
|---|---|---|---|---|---|
| 🟢 Tested | R85 HE | 3123 | Hall effect | — |  |
| 🟢 Tested | R98 HE | 3743 | Hall effect | — |  |
| 🟡 Should work | Beat75 | 2633 | Hall effect | 2.4 GHz, Bluetooth | Its key positions are read from the keyboard when it connects. |
| 🟡 Should work | K75 RGB | 1343 | mechanical | 2.4 GHz, Bluetooth |  |
| 🟡 Should work | K75 RGB | 1679 | mechanical | — |  |
| 🟡 Should work | K85 | 2552 | Hall effect | — |  |
| 🟡 Should work | K85 | 3334 | Hall effect | — |  |
| 🟡 Should work | K85 PRO HE | 2978 | Hall effect | 2.4 GHz, Bluetooth |  |
| 🟡 Should work | K86 | 1168 | mechanical | 2.4 GHz, Bluetooth |  |
| 🟡 Should work | K86 | 2730 | mechanical | 2.4 GHz, Bluetooth |  |
| 🟡 Should work | K86 | 4094 | mechanical | 2.4 GHz, Bluetooth | Its key positions are read from the keyboard when it connects. |
| 🟡 Should work | M86 | 4012 | mechanical | 2.4 GHz, Bluetooth |  |
| 🟡 Should work | R68 HE | 3650 | Hall effect | — |  |
| 🟡 Should work | R82 HE | 2844 | Hall effect | — |  |
| 🟡 Should work | R82 PRO HE | 2798 | Hall effect | 2.4 GHz, Bluetooth |  |
| 🟡 Should work | R85 Ultra | 2968 | Hall effect | 2.4 GHz, Bluetooth |  |
| 🟡 Should work | R86 HE | 3909 | Hall effect | — |  |
| 🟡 Should work | R86 HE | 3973 | Hall effect | — |  |
| 🟡 Should work | R86 PRO | 3910 | Hall effect | 2.4 GHz, Bluetooth | Its key positions are read from the keyboard when it connects. |
| 🟡 Should work | R86 PRO HE | 2793 | Hall effect | 2.4 GHz, Bluetooth |  |
| 🟡 Should work | R86 PRO HE | 2982 | Hall effect | — |  |
| 🟡 Should work | R86 Ultra | 3477 | mechanical | 2.4 GHz, Bluetooth |  |
| 🟡 Should work | R96 PRO | 3788 | mechanical | 2.4 GHz, Bluetooth |  |
| 🟡 Should work | R96 Ultra | 3774 | mechanical | 2.4 GHz, Bluetooth |  |
| 🟡 Should work | R98 GT | 3748 | Hall effect | 2.4 GHz, Bluetooth |  |
| 🟡 Should work | R98 HE | 3903 | Hall effect | — |  |
| 🟡 Should work | R98 PRO | 3754 | Hall effect | — |  |
| 🟡 Should work | R98 PRO HE | 4068 | Hall effect | — | Its key positions are read from the keyboard when it connects. |
| 🟡 Should work | R98 Ultra | 3737 | Hall effect | 2.4 GHz, Bluetooth |  |
| 🟡 Should work | X60 HE | 2929 | Hall effect | — |  |
| 🟡 Should work | X65 | 2942 | Hall effect | — |  |
| 🟡 Should work | X65 (UK) | 3379 | Hall effect | — | Its key positions are read from the keyboard when it connects. |
| 🟡 Should work | X65 HE | 2268 | Hall effect | — |  |
| 🟡 Should work | X65 PRO HE | 2308 | Hall effect | 2.4 GHz, Bluetooth |  |
| 🟡 Should work | X65 PRO HE | 2938 | Hall effect | 2.4 GHz, Bluetooth |  |
| 🟡 Should work | X65 Ultra | 4328 | Hall effect | 2.4 GHz, Bluetooth |  |
| 🟡 Should work | X68 HE | 2270 | Hall effect | — | Its key positions are read from the keyboard when it connects. |
| 🟡 Should work | X68 HE | 2472 | Hall effect | — |  |
| 🟡 Should work | X68 HE | 2902 | Hall effect | — |  |
| 🟡 Should work | X68 HE BR | 3957 | Hall effect | — |  |
| 🟡 Should work | X68 HE V2 | 4298 | Hall effect | — | Its key positions are read from the keyboard when it connects. |
| 🟡 Should work | X68 MAX | 2755 | Hall effect | — |  |
| 🟡 Should work | X68 MAX | 3796 | Hall effect | — | Its key positions are read from the keyboard when it connects. |
| 🟡 Should work | X68 PRO HE | 2370 | Hall effect | 2.4 GHz, Bluetooth |  |
| 🟡 Should work | X68 PRO HE | 2901 | Hall effect | 2.4 GHz, Bluetooth |  |
| 🟡 Should work | X68 Ultra | 2650 | Hall effect | 2.4 GHz, Bluetooth | Its key positions are read from the keyboard when it connects. |
| 🟡 Should work | X68 Ultra | 2833 | Hall effect | 2.4 GHz, Bluetooth | Its key positions are read from the keyboard when it connects. |
| 🟡 Should work | X82 HE | 3086 | Hall effect | — |  |
| 🟡 Should work | X82 HE | 4327 | Hall effect | — |  |
| 🟡 Should work | X82 PRO HE | 2356 | Hall effect | 2.4 GHz, Bluetooth |  |
| 🟡 Should work | X82 PRO HE | 2935 | Hall effect | 2.4 GHz, Bluetooth |  |
| 🟡 Should work | X820 PRO | 3221 | Hall effect | 2.4 GHz, Bluetooth |  |
| 🟡 Should work | X820 SE | 3865 | mechanical | — |  |
| 🟡 Should work | X820 Ultra | 2804 | mechanical | 2.4 GHz, Bluetooth |  |
| 🟡 Should work | X820 Ultra | 3461 | mechanical | 2.4 GHz, Bluetooth |  |
| 🟡 Should work | X820 Ultra | 3922 | mechanical | 2.4 GHz, Bluetooth |  |
| 🟡 Should work | X83 PRO | 3870 | mechanical | 2.4 GHz, Bluetooth |  |
| 🟡 Should work | X83 PRO | 3886 | Hall effect | 2.4 GHz, Bluetooth | Its key positions are read from the keyboard when it connects. |
| 🟡 Should work | X83 PRO | 3991 | mechanical | 2.4 GHz, Bluetooth | Its key positions are read from the keyboard when it connects. |
| 🟡 Should work | X83 Ultra | 3920 | mechanical | 2.4 GHz, Bluetooth | Its key positions are read from the keyboard when it connects. |
| 🟡 Should work | X85 | 4039 | mechanical | 2.4 GHz, Bluetooth | Its key positions are read from the keyboard when it connects. |
| 🟡 Should work | X85 MAX | 2864 | mechanical | 2.4 GHz, Bluetooth |  |
| 🟡 Should work | X85 PRO | 1724 | mechanical | 2.4 GHz, Bluetooth |  |
| 🟡 Should work | X85 PRO | 2952 | mechanical | 2.4 GHz, Bluetooth |  |
| 🟡 Should work | X85 PRO | 3451 | mechanical | 2.4 GHz, Bluetooth |  |
| 🟡 Should work | X85 PRO | 3504 | mechanical | 2.4 GHz, Bluetooth |  |
| 🟡 Should work | X85 PRO | 4084 | mechanical | 2.4 GHz, Bluetooth | Its key positions are read from the keyboard when it connects. |
| 🟡 Should work | X85 Ultra | 2769 | Hall effect | 2.4 GHz, Bluetooth | Its key positions are read from the keyboard when it connects. |
| 🟡 Should work | X86 | 1967 | mechanical | 2.4 GHz, Bluetooth |  |
| 🟡 Should work | X86 | 2408 | mechanical | 2.4 GHz, Bluetooth |  |
| 🟡 Should work | X87 Ultra | 2660 | Hall effect | 2.4 GHz, Bluetooth |  |
| 🟡 Should work | X87 Ultra | 2852 | Hall effect | 2.4 GHz, Bluetooth |  |
| 🟡 Should work | X87 Ultra | 3438 | mechanical | 2.4 GHz, Bluetooth |  |
| 🟡 Should work | X96 HE | 2792 | Hall effect | 2.4 GHz, Bluetooth |  |
| 🟡 Should work | X98 | — | mechanical | 2.4 GHz, Bluetooth | On its cable and through its receiver. It cannot report its settings: Shark Deck shows what it last sent — [more](../protocol/keyboard-shinetek.md). |
| 🟡 Should work | X98 HE | 2964 | Hall effect | — |  |
| 🟡 Should work | X98 PRO | 1996 | mechanical | 2.4 GHz, Bluetooth |  |
| 🟡 Should work | X98 PRO | 2934 | mechanical | 2.4 GHz, Bluetooth |  |
| 🟡 Should work | X98 PRO | 4109 | mechanical | 2.4 GHz, Bluetooth | Its key positions are read from the keyboard when it connects. |
| 🟠 Partial | K85 | 1466 | Hall effect | — | No actuation menu yet: its magnetic settings use other units. |
| 🟠 Partial | X65 HE | 1025 | mechanical | 2.4 GHz, Bluetooth | Whole-keyboard settings only: its key map is not known yet. |
| 🟠 Partial | X83 PRO | 3908 | mechanical | 2.4 GHz, Bluetooth | Whole-keyboard settings only: its key map is not known yet. |
| ⚪ Recognised | AJAZZ × Attack Shark AK029 V2 | 4244 | Hall effect | 2.4 GHz, Bluetooth | Its command set has no driver yet. |

<!-- /generated:lineup -->

## Waiting for a recording

These have official software, but Shark Deck knows neither their USB ids nor
how the software talks to them, so it does not show them when they are
plugged in. One owner's recording is how each gets added: in Shark Deck,
**Settings → Missing a device?**, then pick the device (see
[Missing a device?](#missing-a-device)).

| Kind | Models | The official page's web driver |
|---|---|---|
| Keyboard | X66, X87, M71 | None: their own software only. |
| Keyboard | M36 HE | Its own (attackshark.driveall.cn), not the one the boards above share. |
| Keyboard | AK820, AK820 PRO, AK832 | None: AJAZZ's software. |
| Mouse | G3 PRO on the V8's web driver (controlhub.top) | Its Hub model number. |
| Mouse | ATTACK SHARK × AJ159P | None: AJAZZ's software. |

The Beken mice Shark Deck only names (⚪ above) are known by their USB ids and
model bytes, from the official software's own table: driving one needs its
owner's recording, as for the X8 SE. A Beken mouse on the generic receiver
`1D57:FA60`, which several brands use, is claimed only once it says it is an
X11, an X11 SE, an R1, an X8 SE, a V6, an X6 or an X3; another Attack Shark
model is named, any other is shown as not an Attack Shark device. The V6 is
driven from a community capture of the official software, the X6 and the X3
from that software's own code and captures of theirs. Most X3s and X6s say they
are an R1: Shark Deck tells them by the settings they hold, once they answer.
The 8K receiver `1D57:FA65` waits the same way: the X8 PRO is driven, the
X11 PRO and the X3 PRO named.

## Not supported

| Status | Device | Why |
|---|---|---|
| 🔴 | X2, X2 PRO, X5 mice | No configuration software exists (PAW3212, fixed DPI steps). |
| 🔴 | G6, A2 mice | "No driver" per the store; buttons not programmable. |
| 🔴 | X75, AKS068, AKS068 PRO | QMK / VIA boards: use [usevia.app](https://usevia.app). |
| 🔴 | K87, K68, K6, M87 | Discontinued; no software. |
| 🔴 | MEGA B2's magnetic switches and haptics; screens and knobs; the X11 PRO V2's dock | Protocols not known. The rest of those devices is supported where its family is. |

## Missing a device?

Shark Deck asks by itself: a device it does not support, or not fully, has a
**Help add it** (or **Help complete its support**) panel in its Device tab,
whose button starts the tool below for that device, set to what is missing.
A device it does not show at all is in **Settings → Missing a device?**: pick
it among the USB devices plugged in, say whether it is a keyboard or a mouse,
and the same tool starts for it. Windows and Linux
record; macOS makes the report alone. Or by hand:

1. Download [`tools/SharkDeck-device-report.bat`](../../tools/SharkDeck-device-report.bat)
   (Windows; also attached to each release) and run it. Windows may warn about
   a file from the internet: **More info → Run anyway**. It finds your device
   (one of a brand it does not know, you unplug and plug back in) and reads how
   it identifies itself. It changes nothing on the device and sends nothing
   anywhere.
2. It then makes a **recording**, about 25 minutes. It needs
   [USBPcap](https://github.com/desowin/usbpcap/releases), a free USB capture
   driver (the one Wireshark uses). If it is missing, the tool offers to
   install it: it downloads the official installer, runs it only if it is the
   very file Wireshark ships, makes sure Windows accepts its driver (and takes
   it out again if not), and opens again by itself after the restart USBPcap
   needs. A small window then walks you through the official software,
   one setting at a time, while USBPcap records what the software and the
   device say to each other, the device staying plugged in where it is. The
   official software is the maker's app or, where the device has one, its
   web driver (the maker's web page that sets it up) in Chrome or Edge: the
   recording is the same either way. Only
   that device's traffic is kept, what you type on it is blanked as it is
   recorded (never saved), and a picture of the official software is taken at
   each step, after you have checked it is the right window. Where only you can
   see the value you set (a lowest or highest value, the one you use), the
   window asks you to type it. To show us just one setting that is missing or
   does not work in Shark Deck, choose "Something specific" instead: you do it
   in the official software and write in a note what you did, in a few minutes.
   It all goes into a .zip on your Desktop, the report included. Look through
   the pictures before sending it: anyone can download what is attached to an
   issue.

   On **Linux**, run
   [`tools/sharkdeck-device-report.sh`](../../tools/sharkdeck-device-report.sh)
   in a terminal (`sh sharkdeck-device-report.sh`) instead. It makes the
   report — the device's USB ids and its HID layout, reading only what the
   system already knows — then offers the same recording, the same steps
   answered in the terminal. A web driver runs on Linux as it is, in Chrome,
   Chromium or Edge. The maker's app runs on Windows only: run it in a
   Windows virtual machine the device is passed through to (VirtualBox,
   GNOME Boxes, virt-manager, VMware), or with Wine. Either way the kernel's
   own USB monitor (usbmon, nothing to install) records the cable; it asks
   for your password for that. It keeps the same as on Windows (that
   device only, what you type on it blanked as it is recorded), and saves a
   .tar.gz on your Desktop. Pictures too, as on Windows: you click the
   official software's window once, and only that window is pictured after
   each step. They need an X11 window (Wine's, a virtual machine's, or
   Chrome started with `--ozone-platform=x11`) and ImageMagick or maim;
   without them it records without pictures.

   On **macOS** the same command saves the report alone: a recording needs
   Windows or Linux.
3. [Open a "New device" issue](https://github.com/alexandrewillame/shark-deck/issues/new?template=new-device.yml)
   and attach the .zip or .tar.gz (or, without a recording, the report the
   tool saved on your Desktop).

A device that speaks a protocol Shark Deck already knows can usually be added
from the report alone, as 🟡 until its owner confirms it. One on a protocol
nobody has documented yet (the X8 PRO and the X11, on their Beken chips) is
written from its recording, and stays 🟠 until its owner has tried a test
version.

## How devices are recognised

The USB vendor and product id only say which protocol **family** a device
speaks — `3151:5029` is about a hundred boards of several brands, and `3554`
is the chip maker's id, not Attack Shark's, so another brand's mouse on the
same chip can report the V8 receiver's `3554:F517`. So a device
attaches as "Identifying…", is sent nothing but its family's identify command,
and is bound to a model only by what its firmware answers. Another brand's
device on the same chip gets a "Not an Attack Shark device" card and is never
written to. Details: [`docs/protocol/README.md`](../protocol/README.md).

| Family | USB vendor id | Models | Identified by |
|---|---|---|---|
| ROYUAN keyboards (gen2, yc500) | 3151, 39AB | the keyboards above | firmware model id (`0x8F`) |
| Compx "MOUSE HUB" | 3554 (receivers F517, FB44, FB35; cables F515, F516, FB43) | V8 and its successors | identify reply: cid 124 + model number (mid) + link |
| GearHub-V5 | 3151 (cable 4026, receiver 402D) | R2, R3, X3 PRO (second revision) | device id (`0x8F`) |
| JXC | 373E | R5 ULTRA, R6, R8 | the product id (no model read exists) |
| Beken | 1D57 (X8 PRO: 8K receiver FA65, cable 2126; X11: cable FA55, receiver FA60; X11 SE: cable 2125, receiver FA60; X8 SE: receiver FA60, cable 2120; R1: receiver FA60; V6: receiver FA60, cable 2224; X6: receiver FA60, cable 2055; X3: receiver FA60, cable 201B) | X11, X11 SE, X8 SE, X8 PRO, R1, V6, X6, X3; the others named | the product id on a cable; behind a receiver — FA60, which other brands use too, and FA65, which three models share — the model byte the mouse sends unasked: the X8 PRO, the X11, the X11 SE, the X8 SE, the R1, the V6, the X6 and the X3 driven, the rest named |
| Shinetek | 1A2C (cable A034, receiver 8FFF) | X98 | the product id on the cable; the receiver is several brands' too, and the X98 does not name itself behind it, so Shark Deck asks before the first change ([more](../protocol/keyboard-shinetek.md)) |

Menus follow the model, never its name: one marketing name can cover several
firmware ids with different hardware (three X87 ULTRA ids, one of them
mechanical). Researched November 2026 from the official store, the
manufacturer's site, the vendor's own device registry (read from Attack Shark
Driver v4, its key grids and factory key maps included), the
community projects listed in [`THIRD-PARTY-NOTICES.md`](../../THIRD-PARTY-NOTICES.md),
and linux-hardware.org.

## Known gaps

- The R85 HE's key map is the only hand-verified one. Imported maps are checked
  against the board's own keymap when it connects; below 90 % agreement the
  board falls back to whole-keyboard settings.
- A keyboard with no imported map has its keys found on its own key map the
  first time it connects: each key is placed where the board says it types.
  The line's boards share one command set and one key numbering (an R98 HE's
  recording matches the R85 HE's). A key remapped in the official software
  before that first connection can be missing or misplaced: a factory reset in
  Shark Deck places the keys again.
- Over a 2.4 GHz receiver, a factory reset and the live key-travel test need
  the cable.
