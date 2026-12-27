# Shinetek keyboards (VID 0x1A2C) — the X98

The mechanical X98 (not the X98 HE nor the X98 PRO, which are ROYUAN boards).
Driver: `app/src/main/devices/drivers/shinetek-keyboard.ts`; the model, its
layout and its effects: `catalog/shinetek-keyboards.ts`; the frames, as tests:
`shinetek-keyboard.test.ts`.

**The keyboard cannot be read.** It answers one command, its status. The
official software reads nothing else back, so Shark Deck shows what it last
sent, asks the owner's OK before the first change, and refuses a change while
the keyboard does not answer.

**Shark Deck has not run on an X98 yet.** `ported-from-vendor`, except what is
marked `inferred` below.

## Where this comes from

| Source | What it gave |
|---|---|
| The X98 owner's recording of the official software, [issue #11](https://github.com/alexandrewillame/shark-deck/issues/11) (2026-12-27): most of it through the receiver, lighting and the reset on the cable too | every frame marked "recorded" |
| The X98's official software: its layout file (facts only) | the lights' order, the keys fixed on the Fn layer, the effects and their controls |
| The chip maker's own web driver, `ajazz.shinetek-ic.net` (its AK108 V2 page; facts only) | the media codes, macros, shortcuts, key response, the ids in the status answer |
| [ajazz-linux](https://github.com/prasoondev/ajazz-linux) (MIT), [AJAZZ_AK820MAX_LINUX_DRIVER](https://github.com/AayamPokhrel/AJAZZ_AK820MAX_LINUX_DRIVER) (MIT or Apache-2.0) | the seven colours in order, the same commands on other keyboards of the line |
| [BrimDeck](https://github.com/MoFeng2223/BrimDeck) (Apache-2.0), [Octans](https://github.com/s0ng1v/Octans) (GPL-3.0, facts only) | which brands' keyboards sit behind the receiver |

## Endpoints

| USB id | What it is |
|---|---|
| `1A2C:A034` | the X98 on its cable, "USB Gaming Keyboard" |
| `1A2C:8FFF` | the 2.4 GHz receiver, "2.4 Wireless Device" |

Both: usage page `FF02`, usage `0002`, output and input reports of 64 bytes,
no report id. The same frames on both.

`1A2C` belongs to the chip maker and is on many brands' keyboards, so no other
product id is touched. **The receiver is shared**: AJAZZ (AK820, AK820 Max,
AK108 V2) and LANGTU (T75, T98) keyboards ship with the same `8FFF`, and some
mice too. It attaches as "Identifying…", and is sent only the status request.
Newer keyboards give their own ids in the answer and are shown as not Attack
Shark's; the X98 leaves them at zero. So a keyboard that does not name itself
is taken for an X98, and Shark Deck asks its owner whether it is one before
anything is changed.

## Frames

`aa 55 cc 33 <command> <arguments>`, padded with zeros to 64 bytes. No
checksum, no answer.

| Command | Arguments | What | Seen |
|---|---|---|---|
| `0E` | — | status (below) | recorded |
| `04` | layer, key, target | what a key sends | recorded; the Fn layer `inferred` |
| `07` | effect − 1, brightness 0–4, speed 0–4, 0, colour 0–7 | lighting | recorded |
| `0B`, `F6`–`FB`, `0A` | 54 bytes in each `Fx` | the colour of every key | recorded |
| `0C` | 1–4 | sleep after 2, 15, 30 minutes, or never | recorded |
| `0D` | 1–3 | key response | `inferred` |
| `10` | 0, 1 | the Fn key: held, or pressed to switch | recorded |
| `08` | — | factory settings | recorded, on the cable |
| `00`, `01`, `02` | 54 bytes in each | a macro on a key | `inferred` |

Never sent: `0F` clears every key (the software sends it before it writes a
profile), `09` and `F0`–`F5` stream a picture the keyboard does not keep (its
music and screen effects), `12`–`14` are for other models.

### Status, `0E`

`0e <battery %> <link> <charging> <vid hi> <vid lo> <pid hi> <pid lo> <fw> <fw>`

- link: 0 no keyboard behind the receiver, 1 through the receiver, 3 on the cable.
- recorded: `0e 4f 01` through the receiver, `0e 60 03` on the cable.
- the X98 leaves everything from the charging byte on at zero, charging or not.
- it also comes unasked about every 5 seconds: what waits is dropped before asking.

### Keys, `04`

`04 <1 base, 2 Fn> <the key's HID usage> <target>`: A to B is `04 01 04 05`.
The key given its own usage is reset, on either layer. The software leaves 220
to 246 ms between two keys. There is no "off", and one Fn key cannot be
remapped at all: the Fn key itself.

On the Fn layer the software also keeps Esc, `` ` ``, 1, Backspace, Q, W, E, R,
`\`, Enter, X, Win and the arrows for itself.

`04 02` was recorded once, with no key in it (`04 02 00 00`: none was selected
in the software), so an assignment on the Fn layer is `inferred`.

A target is a HID usage, or one of these (F1 to Volume + was recorded,
`04 01 3a ea`; the others `inferred`):

| | | | | | |
|---|---|---|---|---|---|
| `E8` media player | `E9` volume − | `EA` volume + | `EB` mute | `EC` stop | `ED` previous |
| `EE` play / pause | `EF` next | `F0` mail | `F1` home page | `F2` calculator | `F3` back |
| `F4` forward | `F5` stop loading | `F6` refresh | `F7` search | `F8` favourites | `F9` my computer |

### Lighting, `07`

- 19 effects, numbered from 1 (0 on the wire). None has a direction. Effects 2
  (dots), 5 (spectrum) and 10 have their own colours, 7 (static) no speed.
- colours: 0 red, 1 green, 2 blue, 3 yellow, 4 magenta, 5 cyan, 6 white, 7 rainbow.
- a higher speed value is faster.
- off is the effect it is on, at brightness 0 (recorded: `07 11 00 03 00 07`).

Recorded: effect 7 in blue at full brightness, `07 06 04 03 00 02`.

### Colours of single keys

`07 17 <brightness> <speed> 00 07` (effect 24), `0b`, then the 108 lights as
red, green, blue in six reports of 18, `f6` to `fb`, 4 to 5 ms apart, then `0a`,
which keeps them. The lights run back and forth along the rows from Pause (0):
Esc is 15, Space 94. 42, 96 and 104 to 107 have no key. "Every key" in the
software lit all the others.

### Macros, `00` to `02` (`inferred`)

`<layer> <key> <times 1–255> <events> (<usage> <wait>)…`, 54 bytes to a report,
20 ms apart, at most 60 events. The wait after an event: the top bit is set for
a release, the next two are the unit (10, 50, 100 or 1000 ms), the low five how
many, so 10 ms to 31 s. The macro is stored on the key that plays it.

Several keys on one key (Ctrl+C) go the same way: held keys down, the key down
and up, held keys up, 10 ms apart.

### Key response, `0D` (`inferred`)

| | on the cable | through the receiver |
|---|---|---|
| 1 | 2–3 ms | 5–6 ms |
| 2 | 4–5 ms | 7–8 ms |
| 3 | 6–7 ms | 9–10 ms |
