# Beken mice (VID 0x1D57)

X11, X11 SE, X11 PRO V2, R1, X6, X3, X3 MAX, X3 PRO (first revision), X1,
X8 SE, X8 PLUS, X8 PRO, G3, G3 PRO, V3, V3 PRO, V6.

**Shark Deck drives eight of them: the X8 PRO through its 8K receiver
(`1D57:FA65`) and on its cable (`2126`), the X11 on its cable (`FA55`) and
through its receiver (`FA60`), the X11 SE on its cable (`2125`) and through
the same receiver, the R1 and the X8 SE through that receiver too (the X8 SE
on its cable, `2120`, by inference) — all from their owners' recordings —
then the V6 through that receiver and on its cable (`2224`), from a community
capture of the vendor software, and the X6 and the X3 through it and on their
cables (`2055`, `201B`), inferred from the vendor software's code and community
captures of their own software**,
`app/src/main/devices/drivers/beken-8k-mouse.ts`. The others it shows and never
talks to (`app/src/main/devices/catalog/beken-mice.ts`): a
card with the model's name where its PID is its own, "Not supported yet",
nothing read or written. This page records what is known, so a driver can be
written once someone can check it on a mouse.

## The X8 PRO's 8K receiver (FA65)

From an owner's USB recording of the vendor's "Attack Shark Software" 1.0.0.2,
made with the device report tool (78 steps, November 2026,
[issue #1](https://github.com/alexandrewillame/shark-deck/issues/1)). Every
frame Shark Deck sends reproduces a recorded one byte for byte
(`beken-8k-mouse.test.ts`): `ported-from-vendor`, and its owner runs it.

**Which mouse.** The vendor software shares this receiver between three
models, the X8 PRO (model byte `08`), the X11 PRO (`BE`) and the X3 PRO (`01`)
(its own table, as the attack-shark-configurator project read it). Shark Deck
attaches it as "Identifying…" and listens, sending nothing, until the mouse's
first announcement (below) gives its model byte: `08` is driven, the other two
are named, anything else is an unknown card.

**Transport.** Output report 4 on the vendor collection `FF01:0002`
(interface 2), 64 bytes; the receiver answers on input report 4. The mouse
says things unasked on `FF00:0001`, input report 3, which Shark Deck reads
beside the settings collection (`DeviceDescriptor.events`): `03 08 40 <state>
<percent>` (the battery, every 2 s; state 3 on the cable, charging; `08` is the
X8 PRO's model byte; the other states are [below](#what-a-mouse-says)) and
`03 08 10 <stage>` (the DPI button). The stage it
announces is the one Shark Deck sends with the next DPI-block change, so a
change no longer moves the mouse back to the stage Shark Deck last sent.

**Frame.** `04 <len> 00 <cmd> <inner> 01 <body…> <sum>`:

- `<len>`: the bytes from the report id to the end of the checksum;
- byte 2: `00` (the macro upload continues in a second report with `01`);
- `<inner>`: the bytes from `<cmd>` to the end of the body;
- `<sum>`: the 16-bit big-endian sum of every byte before it.

A data block ends its body with the 16-bit sum of its own data bytes.

**Answers.** `04 06 c0 01 00 cb` when the receiver has the frame, then
`04 06 c1 <s> 00 <sum>`: `01` when the mouse took it (10–700 ms in the
recording), `00` after about 2 s without an answer from the mouse.

**Nothing is read.** The vendor software never asks the mouse for anything: it
keeps the settings itself and always writes whole blocks. So does Shark Deck,
keeping each block as it last went out (per model). Until a block has been
sent once, the menus show starting values, and the first change sends the
whole block as shown; the confirmation before the first write says so.

| Command | Block | Content |
|---|---|---|
| `0x04` | DPI and sensor | 47 data bytes: flags A (bit 4 lift-off 2 mm, else 1 mm; bit 0 ripple control), flags B (bit 4 angle snapping; bit 0 motion sync), stage mask (`3f` = six stages), one "doubled" bit per stage, `00`, 8 low bytes, 8 high bytes, active stage (1-based), 8 RGB colours, `02`; then their sum and 4 zeros. A stage is `(raw + 1) × 50`, raw over its low and high bytes, or `× 100` with its doubled bit: 40000 is raw 399 doubled. The vendor software sends 50s up to 26000 and doubled 100s above (LinShark's captures; the vendor's own table): so does Shark Deck. |
| `0x05` | power | 8 data bytes: `00 03 a8 00 ff 00` (meaning unknown, sent back unchanged), sleep in half-minutes, key response in 2 ms units; then their sum and 2 zeros. |
| `0x06` | polling | `<code> <FF − code> 00 00 00 00`: 125 Hz `14`, 250 `24`, 500 `34`, 1000 `44`, 2000 `54`, 4000 `64`, 8000 `74`. |
| `0x08` | buttons | 18 slots `[action, modifiers, usage]`, then their sum. Slots 0–2 left, right, middle; 3 the DPI button; 4 the rear side button (Backward by default); 5 the front one (Forward); 6 `3c` (unknown); 16–17 the wheel. |
| `0x09` | macros | Two reports: `04 40 00 09 6f 11 <data 56>` and `04 39 01 <data 50> <sum16 of the data>`, each closed by the sum of its own bytes. The data, 106 bytes: four zeros, the repeat count, the event count, then two bytes an event — the delay after it in ms (7 bits), its top bit set on a release, then the key's usage, or `f1`–`f5` for the left, right, middle, back and forward buttons (`inferred`: LinShark's capture of this mouse's own software sent all five; the X11 community driver uses the same codes). `11` is the button's id: button 4's, whose bytes are `12 00 11` ([macros](#macros-one-for-each-button)). The receiver answers the first report `c0` only, the second `c0` then `c1`. |
| `0x0C` | ? | `0c 0a 01 fe 01 fe 00 00 00 00`, sent before every whole-profile write. Never sent by Shark Deck. |

Button actions recorded: `01` off, `02` left, `03` right, `04` middle, `05`
backward, `06` forward, `08` fire (clicks while held, nothing to set), `09`
scroll up, `0e` / `0f` DPI + / −, `10 00 03` easy aim, `11` a key (modifier
bits, then its usage: Ctrl + C is `11 01 06`), `12` a macro, `17` next track,
`18` play / pause, `1a` mute, `1b` / `1c` volume + / −, `1d` calculator, `1e`
email, `20` / `21` browser forward / back, `22` browser stop, `23` My Computer,
`24` refresh, `25` browser home. The vendor software's Favorites is the key
Ctrl + Shift + O (`11 03 12`), and its whole shortcut list is keys with
modifiers (Alt + F4 is `11 04 3d`, Win + Shift + S `11 0a 16`), `15` media
player, `16` previous track, `19` stop, `26` search (the 11-24 recording).
Inferred from the defaults and the run of codes: `0a` scroll down, `0d` DPI
loop.

Profiles live in the vendor software: switching one rewrites every block
(`0x0C`, `0x04`, `0x05`, `0x06`, `0x08`, a second apart). Its macro editor
shows each event with its own delay ("A Pushed 100, A Release 10, B Pushed
100, B Release 1" is `64 04 8a 04 64 05 81 05`); a delay above 127 ms is in
neither recording (see the macros' delays, below). Neither recording has the vendor's
"Reset Profile".

## The X8 PRO on its cable (2126)

From the owner's second recording (79 steps, 2026-11-19), over the cable. The
mouse takes the very blocks the receiver carries, as **feature reports** on its
`000B:0000` collection (interface 2): `<id> <len> 01 <data> <sum16 of data,
big-endian>`, the length counting the zeros the receiver's frames pad with —
DPI `04 38` (47 data bytes), power `05 0f` (8), buttons `08 3b` (54); polling is
`06 09 01 <code> <0xFF − code> 00 00 00 00`. Byte for byte in
`beken-8k-mouse.test.ts`; `Beken8kCableMouse` in `drivers/beken-8k-mouse.ts`.

**It answers reads.** `a0 <id> <len> 00 01` (feature report 0xA0) asks for a
block; a GET of report 0xA0 answers `a0 01` once it is ready; a GET of the
block's report returns it. The vendor software reads polling, DPI and power so
when it starts (never the buttons). So on the cable every change starts from
the mouse's own block, its active stage included.

**Polling holds two rates.** The byte's high half is the receiver's rate
(`1`–`7` = 125–8000 Hz), the low half the cable's (`1`–`4` = 125–1000 Hz):
through the receiver the software changes the high half only, on the cable the
low half only.

**What both recordings show.**
- The DPI block's byte 21 (frame byte 24 on the cable) is the active stage,
  1-based. The DPI button changes it on the mouse, and the mouse announces it
  (`03 08 10 <stage>` on input report 3, through the receiver and on the
  cable). Shark Deck sends the stage it last heard, so a change does not move
  the mouse to another stage.
- The eight colours, in the vendor software's order: red, green, blue, yellow,
  cyan, magenta, orange, white. The vendor software never changes them, and
  the mouse keeps them so (the cable's read). The mouse lights stage n with
  entry n of the last table it was sent. Shark Deck 0.3.6 to 0.3.8 turned the
  table to start at the stage a block made current; after a block on stage 4
  the X8 PRO lit stage 5 green and, after one on stage 5, stage 6 yellow:
  entries 5 and 6 of the turned tables (its owner's device log, 2026-11-25).
  Shark Deck now sends the vendor's table unchanged, every time, which also
  puts back a table an earlier version turned. `inferred` from that log.
- Button slots: 0 Left, 1 Right, 2 Middle, 3 the DPI button (underneath),
  4 Backward (button 5, the side button nearer the rear, factory `05`),
  5 Forward (button 4, nearer the front, factory `06`). The report tool used to
  name the rear button "button 4 (Back)" and the front one "button 5
  (Forward)", the reverse of the vendor software's numbers; it now names them by
  where they are, and the first driver, which followed the tool's names, had
  4 and 5 swapped.
- Power: sleep in half-minutes (1–60: 30 s – 30 min), key response in ms ÷ 2
  (2–25: 4–50 ms), deep sleep in minutes in the high halves of bytes 1 and 2,
  as on the X11: the vendor's pages showed 11 min as `b8` and 4 min as `48`
  in byte 2 (below the 10 min its owner gave as the slider's end).
- Macros: the receiver's data as feature report 9, two reports of 64 bytes,
  `09 40 <id> 00 <data 60>` and `09 40 <id> 01 <data 46> <sum16>`, 200 ms
  apart; the mouse answers `03 08 50 00 09` on its announcement collection
  (`000A:0000` on the cable).

## The X11 (cable FA55, receiver FA60)

From an owner's recording of the same vendor software, 1.0.0.2 (95 steps,
2026-11-19, [issue #2](https://github.com/alexandrewillame/shark-deck/issues/2)),
on the cable. `BekenX11Mouse` in `drivers/beken-8k-mouse.ts`: every frame it
sends reproduces a recorded one byte for byte (`beken-8k-mouse.test.ts`), and
its owner runs it.

**The X8 PRO's cable protocol.** The same feature reports on `000B:0000`
(interface 2), the same blocks, checksums and button codes. The cable's reports
are shorter — DPI 52 bytes, power 13, polling 9, buttons 59 — while the length
bytes still count the padding (`04 38`, `05 0f`).

**One read holds every block.** The vendor software asks with
`a0 0a 80 00 01` (feature report 0xA0; the mouse turned its first request down
each time, and took the same one 200 ms later), gets `a0 01` from report 0xA0
300 ms on, then reads report 10, 128 bytes: `0a 80 01`, the polling code and its
complement, the DPI block (47 bytes and a zero), the power block, the button
block — each followed by its sum, **low byte first** — then zeros. Each block
is the one the software's next change sent, that change aside. Button slots the
mouse holds as `00 00 00` the software sends as `01 00 00` (off). It also reads
report 11 (`0b 08 01 10`, meaning unknown). Shark Deck reads report 10 the same
way, when a tab opens and after each change.

**What differs from the X8 PRO.**
- DPI: the vendor software's table, one for the whole line
  (`encodeBekenTableDpi`). To 10000 a stage's code is `ceil(2 × DPI / 85) − 1`
  — 50 → `01`, 400 → `09`, 800 → `12`, 1600 → `25`, 3200 → `4b`, 6400 →
  `96`; one less where the division is whole (850 → `13`), and 300 → `06`,
  its one exception. 10100–12000: `ceil(DPI / 85) − 1` with the stage's high
  byte `01` (12000 → `8d`). 12100–20000: the same code with the stage's bit in
  bytes 3 and 4 instead, the high byte clear. 20100–22000: the high byte and
  both bits, with the code of half the value rounded down to 100 (22000 →
  `81`; 20300 sends what 20200 does). 50 to 22000, in 50s to 10000 and 100s
  above. The recording has 50 to 6400, 12000 and 22000; the rest is the
  table, as the attack-shark-configurator project read it out of the vendor's
  `AttackShark.exe`, which every recorded value matches, as does the X11
  tools' own table (OpenSharkX11). Earlier versions of Shark Deck sent
  12050–21750 with the high byte alone, and multiples of 42.5 one code higher.
- The switches: byte 0 bit 0 is angle snapping, byte 1 bit 0 ripple control.
  No lift-off or motion sync.
- Polling: one code, 1000 ÷ the rate (`08` 125 Hz, `04`, `02`, `01` 1000 Hz).
- Button slots: 0 Left, 1 Right, 2 Middle, **6 Forward (button 4, the front
  side button, factory `06`), 7 Backward (button 5, the rear one, factory
  `05`)**, 16–17 the wheel, 5 the DPI button. The vendor software lists five
  buttons and draws "4 Adelante" (Forward) on the front one and "5 Atrás" on
  the rear one (its pages, in the recording); it does not let you remap the
  DPI button, and neither does Shark Deck. The owner's steps mixed the two
  side buttons up (the report tool still named them the wrong way round
  then); the factory actions, the vendor's reset, its read and its pages
  agree.
- The power block holds the light too: the high half of byte 0 is the
  effect (0 off, 1 static, 2 breathing, 3 neon, 4 colour breathing, 5 static
  colour, 6 mixed breathing — the vendor software's names, through its
  owner's Spanish), the low half of byte 1 the speed (1 the fastest to 5 the
  slowest), that of byte 2 the brightness (1 to 8), bytes 3–5 the colour.
  Static takes a brightness and a colour, breathing a speed and a colour,
  static colour a brightness, neon a speed (the software's pages). Deep
  sleep, 1–60 min, is the high half of byte 1 then that of byte 2 (`01 38`:
  3 min). Then sleep in half-minutes and key response in ms ÷ 2, as on the
  X8 PRO. Since the block holds all of that, Shark Deck sends it only as the
  mouse has just reported it.
- The active stage is the DPI block's byte 21, 1-based; the factory has
  stage 2.

**Input report 3** carries `03 55 …` (`55` is the X11's model byte):
`40 <state> <percent>` every 2 s (the battery; state 3 on the cable), `10
<stage>` when the DPI button moves, `50 00 <report>` after each block written
([what a mouse says](#what-a-mouse-says)).

**Macros** are the X11 SE's, under the X11's own ids
([macros](#macros-one-for-each-button)). Its owner built one in the software's
macro manager but did not put it on a button, so nothing was sent.

**Through its receiver (FA60).** The receiver ("2.4G Wireless Device" by
LXDDZ) is one other brands' mice use too, and it does not say what is behind
it. The mouse does, unasked: byte 1 of its notifications on input report 3 is
its model (`55`), and they come on a collection of their own (`000A:0000`).
So Shark Deck opens that one first and sends nothing; only on `55` (or the
X11 SE's `07`, the R1's `10`, below) does it
open the settings collection (`000B:0000`) and drive the mouse — another
model's byte gives a named card, an unknown one an "Unrecognised" card, and
nothing is written to either. Through the receiver the vendor software read
report 10 and sent the cable's very blocks, padded to the receiver's report
sizes (56, 15, 9, 59 bytes). Once, a mouse just woken answered a change with
`03 55 00 00 01` then `03 55 01 00 00`, and the software sent the change
again 500 ms later until `03 55 50 00 05` came; Shark Deck sends it again
while the mouse reads back otherwise.

Not driven yet: the vendor's reset (`0c 0a 01 fe 01 fe` on report 12, then
every block).

## The R1 (receiver FA60)

From two owners' recordings of the same vendor software, 1.0.0.2, through the
receiver: 52 steps on 2026-12-05
([issue #6](https://github.com/alexandrewillame/shark-deck/issues/6)), then key
response and macros on 2026-12-30, on a mouse with a newer firmware
([issue #12](https://github.com/alexandrewillame/shark-deck/issues/12)). The
software calls it "R1 Mouse"; its model byte is `10`. `BekenR1Mouse` in `drivers/beken-8k-mouse.ts`: every frame it sends
reproduces a recorded one byte for byte (`beken-8k-mouse.test.ts`); none has
reached an R1 from Shark Deck yet.

**The X11's protocol.** The same feature reports on `000B:0000`, the same
blocks and lengths (DPI 52 bytes, power 13, polling 9, buttons 59), the same
switches (angle snapping byte 0, ripple control byte 1), polling as
1000 ÷ the rate, the same button codes, sleep in half-minutes (0.5–30 min),
deep sleep in the high halves of power bytes 1 and 2 (1–60 min), the active
stage in DPI byte 21 (1-based). No light: the power block's first six bytes
stay `00 03 a8 00 ff 00` (deep sleep's halves aside).

**What differs from the X11.**
- It is read a block at a time, as the X8 PRO's cable is: `a0 <id> <len> 00
  01` (polling `06 09`, power `05 0f`, DPI `04 38`, buttons `08 3b`), `a0 01`
  from report 0xA0 500 ms later, then the block. Report 10 is never asked for.
  The length its answers give goes by its firmware, which report 11 tells: two
  bytes more than asked for on the first mouse (`0b 0a 10 00 83 01 01`: `04 3a
  01 …`, `05 11 01 …`, `06 0b 01 …`, `08 3d 01 …`), the asked one on the second
  (`0b 08 10 70 83 01 05`: `04 38 01 …`, `05 0f 01 …`, `06 09 01 …`, `08 3b 01
  …`). The data and its sum (high byte first) sit where the asked length puts
  them on both. Up to 0.3.18 Shark Deck took the first only, so it never read a
  mouse of the second kind.
- DPI: the X11's table, to 18000 (12000 → `8d`, high `01`; 18000 → `d3`,
  both bits, the high byte clear). Nothing between 12000 and 18000 was
  recorded: that is the table. The factory stages read 800, 1600, 2400, 3200,
  5000 and 18000.
- Six buttons: slot 6 Forward (button 4, the front side button, factory
  `06`), slot 7 Backward (button 5, the rear one, `05`), and slot 3 the DPI
  button behind the wheel (factory `0d`, "DPI Cycle"), which the software
  numbers 6 and offers to remap. Slots 4 and 5 hold `3c` and `0f`. The second
  mouse held `00 00 00` in slot 5 and in the slots after 7; the software sent
  those back at their factory action (`0f`, `01`), and so does Shark Deck. It
  gives the wheel's two slots (16 and 17) back the other way round from how they
  were sent (its owner's log, 2026-12-31: `0a`, `09` sent, `09`, `0a` read, and
  the reverse); Shark Deck always sends the reset's `09`, `0a`.
- Key response: 4 to 50 ms, sent halved (`02`, `19`; 18 ms → `09`). Its macros
  are the X11 SE's, under the slot counted from 1: button 4 `07`, button 5
  `08`, the reports some 300 ms apart.
- Its battery on input report 3 comes in tenths: `03 10 40 01 09` every 2 s,
  and the software's gauge drew 90 %. `03 10 10 <stage>` when the DPI button
  moves, `03 10 50 00 <report>` after each block written.

The software's reset sends `0c 0a 01 fe 01 fe`, then each block: the factory
DPI stages with stage 2 active and ripple control on, sleep 30 s, deep sleep
10 min, key response 8 ms, 1000 Hz, the factory buttons. Shark Deck does not
send `0x0C`. On its cable (`FA61`, which X6s and X3s use too) the R1 is only named: an X3 sends no
battery there (its owner), and nobody has read one back there, so nothing
tells the three apart. X3s and X6s send model byte `10` too: see "Model byte
0x10" below.

## The X11 SE (cable 2125, receiver FA60)

From an owner's recording of the same vendor software, 1.0.0.2 (104 steps,
2026-12-06, [issue #8](https://github.com/alexandrewillame/shark-deck/issues/8)),
through the receiver, then on the cable ("X11SE Mouse" by ATTACK SHARK,
`1D57:2125`, release 1.10). Its model byte is `07`. `BekenX11SeMouse` in
`drivers/beken-8k-mouse.ts`: every frame it sends reproduces a recorded one
byte for byte (`beken-8k-mouse.test.ts`). Its owner runs it: DPI and battery
work; a macro did not, up to Shark Deck 0.3.16
([why](#macros-one-for-each-button)).

**The X11's protocol.** Report 10 read the same way (the mouse turning the
first request down at times), the same blocks and report sizes on both
connections (the cable's DPI 52 bytes, power 13, polling 9, buttons 59), the
same switches, polling as 1000 ÷ the rate, the same five buttons and codes
(slot 6 Forward, button 4, the front side button; slot 7 Backward), the
same power block, battery in percent (`03 07 40 01 64`), and the same
factory settings: the vendor's reset wrote the X11's blocks byte for byte
(800, 1600, 2400, 3200, 5000 and 22000, stage 2 active, sleep 30 s, deep
sleep 10 min, key response 8 ms). The software calls the two sleeps "sleep
level 1" (half-minutes, byte 6) and "sleep" (1–60 min, the high halves of
bytes 1 and 2): its owner's "sleep" steps moved the second one.

**What differs from the X11.**
- DPI to 24000: the X11's table on, 24000 → `8d` with the high byte and both
  flag bits, where the X11 stops at 22000 (recorded: 50 → `01`, 400 → `09`,
  1000 → `17`, 1200 → `1c`, 2400 → `38`, 3200 → `4b`, 12000 → `8d` high).
  The software shows its factory `81` as 22000. The vendor's table, as one
  community project read it, sets only byte 3's bit here; the recording's
  24000 sets both, as the X11's 22000 does.
- No light: the software has no lighting page for it. The power block's
  bytes 0 and 3–5 change only with the vendor's reset.
- Macros: 126 data bytes in three feature reports 9, 500 ms apart: `09 40 <id>
  00 <data 60>`, `09 40 <id> 01 <data 60>`, `09 0c <id> 02 <data 6> <sum16>`
  ([macros](#macros-one-for-each-button)).
- The software rewrites a profile of its own over the mouse's: its first
  change sent the DPI block's unused stages 7 and 8 as `01` where the mouse
  had reported `00`, and stage 1 active where the mouse was on stage 6.
  Shark Deck sends the mouse's own block back, the change aside.

## The X8 SE (receiver FA60; cable 2120)

From an owner's recording of the same vendor software, 1.0.0.2 (2026-12-18,
[issue #10](https://github.com/alexandrewillame/shark-deck/issues/10)),
through the shared receiver (release 11.08), every setting its software
offers. Its model byte is `02`. `BekenX8SeMouse` in `drivers/beken-8k-mouse.ts`:
every frame it sends reproduces a recorded one byte for byte
(`beken-8k-mouse.test.ts`); none has reached an X8 SE from Shark Deck yet.

**The X11 SE's protocol.** Report 11 then report 10 read the same way (`0b 08
02 00 83 01 01`, then the four blocks), the same blocks and sizes, the same
switches (byte 0 angle snapping, byte 1 ripple control: the software's "Angle
Snap" and "Ripple Control" pages, in the recording's pictures), polling as
1000 ÷ the rate, the same power block (sleep in half-minutes, deep sleep in
the high halves of bytes 1 and 2, key response in 2 ms), the same button codes
and media keys (Favorites as Ctrl + Shift + O), battery in percent (`03 02 40
01 10`, 16 %, the software's gauge nearly empty), and the macro's three
reports, frame for frame, under the X8 PRO's ids.

**What differs from the X11 SE.**
- DPI to 25000 (the software's sliders), and its flags split: the X11's
  table to 12000, then byte 3's bit alone to 20000, the high byte with it to
  24000, and byte 4's bit alone from 24100 (25000 → `c7` with byte 4's bit,
  recorded; 24100–24900 the vendor's table: `bd be bf bf c0 c2 c2 c3 c4`).
- The X8 PRO's button block: slot 3 the DPI button (factory `0d`, "DPI
  Cycle"), slot 4 Backward (button 5, the rear side button), slot 5 Forward
  (button 4, the front one), slot 6 `3c`. The software lists five buttons.
- Its factory settings (the vendor's reset): 800, 1600, 2400, 3200, 8000 and
  25000, stage 2 active, angle snapping off, ripple control on, 1000 Hz;
  the power block and buttons as the X11's and the X8 PRO's.

On its cable the vendor software's table gives it `2120`; Shark Deck drives
it there as through the receiver, as the X11 SE's cable is: `inferred`. The
recording's other-connection steps went through the receiver again (nothing
from `2120` in it), and its owner could not connect it by Bluetooth.

## The V6 (receiver FA60; cable 2224)

From the attackshark-v6-rs project's captures of the vendor software on a V6
(2026-10-12: its `hiddriver_17.dll` calls on the cable, its hidapi calls
through the receiver; no licence, so facts only), not from a recording made
with Shark Deck's tool. Its model byte is `24`. `BekenV6Mouse` in
`drivers/beken-8k-mouse.ts`: every captured frame reproduced byte for byte up
to its sum (`beken-community.test.ts`; the software handed hidapi 56 and 15
bytes, sent at the report's own length); none has reached a V6 from Shark
Deck yet.

**The X8 SE's protocol.** Report 10 read through the mailbox on both
connections (the software asked for the firmware version first, `0b 08 01
06`), the same blocks at the same lengths, the X8 SE's DPI table — the
software's reset sent the X8 SE's very DPI block: 800, 1600, 2400, 3200, 8000
and 25000, stage 2 active, 25000 as `c7` with the second flag alone — polling
as 1000 ÷ the rate, the X11's power block. What differs:

- Its two switches the other way round: ripple control in the DPI block's
  first byte, angle snapping in its second (the project's owner, on the
  software's boxes; the vendor's V3 page builds them in that order too).
  Factory: angle snapping on. Which of the two is ripple control is
  `inferred`: the only other box the software shows for it.
- Its buttons: slot 3 Backward (button 5), slot 4 Forward (button 4), slot 5
  the DPI button (`0d`), slot 6 `3c`, 16 and 17 the wheel (`0a`, `09`).
- Its battery as `03 24 41 01 <percent>`: event `41`, where the others send
  `40`.
- Changing the sleep, the software also turned the power block's light-speed
  half from 3 to 6; the V6 has no light, and Shark Deck sends that half back
  as the mouse reported it.

That project reads the DPI codes as `DPI ÷ 50 − 1`; they are the vendor's
table (its "950, 1900, 2850, 3800, 9450, 10000" are the factory 800 … 25000).
It sends `0c 0a 01 fe 01 fe` before every change as a commit; that report
selects the profile and sets the profile count (the V6 answered `0c 0a 01 fe
05 fa`, five, before the software sent it), and Shark Deck never sends it. The
software sent the power block alone, as Shark Deck does.

## The X6 and the X3 (receiver FA60; cables 2055, 201B)

No recording of our own of either. What the vendor software does with them
(attack-shark-configurator read it out of `AttackShark.exe`: its pages 1 and
2, built alike) agrees with what their own software sends: the X3's (`X3.exe`;
the Attack-Shark-X3 and attack-shark-x3-linux projects' captures) and the X6's
(`X6.exe`; attack-shark-linux's), all MIT. So Shark Deck drives them by
inference (`BekenX6Mouse`, `BekenX3Mouse`; `beken-community.test.ts`
reproduces the captured frames):

- **Their own DPI block**, one byte a switch: lift-off (`0` 1 mm, `1` 2 mm),
  ripple control, the stage mask, angle snapping, motion sync; each stage as
  `DPI ÷ 50 − 1` over its low and high bytes (50–26000); the indicator byte
  `01`, where the X11 family's is `02`. The X3's software's reset, `04 38 01
  01 00 3f 00 00 0f 1f 2f 3f 7f 07 …` (800 to 6400, then 26000 as `07` and
  `02`, lift-off 2 mm), sum `0e 9a`: Shark Deck builds it byte for byte. The
  X6's, `04 38 01 00 00 3f 00 01 0f 17 1f 3f 6f 07 …` (800, 1200, 1600, 3200,
  5600 and 26000), sum `0e 72`, too.
- **The X6's own software and the switches.** Ripple control on changed the
  same byte; angle snapping on set both its byte and the lift-off's. That
  project reads the last byte as the lift-off, but it went out as `01` while
  the software showed 1 mm and motion sync on: this layout. Shark Deck sets
  each switch's own byte and no other.
- **The X11's other blocks**: power (the X6's light in it, as the X11's; the
  X3 has none), polling, buttons (slot 6 Forward, slot 7 Backward), macro.
- **The X6's two DPI buttons**, behind the wheel: slot 4 DPI + (factory `0e`),
  slot 5 DPI − (`0f`), which its own software numbers 6 and 7 and lets you
  remap. The X3 holds `3c` in slot 4.
- **The battery in tenths**, as the vendor software reads the X6's, the X3's
  and the R1's (`03 10 40 01 09` is 90 %).
- **Read as the vendor software reads them**: the firmware version first
  (report `0x0B`), then a `0x10xx` firmware a block at a time (the R1's way,
  its answers two bytes over the asked length), any other in report 10. An
  X3's owner tried it on that mouse through the receiver
  ([the reply](https://github.com/enthonyaraujo/attack-shark-x3-linux/issues/7)):
  version `10 00`, then polling, DPI, power and buttons, every sum right, and
  no answer while the mouse was asleep. ATKsoft (MIT) reads an X6 so on Linux.
  Nobody has tried a read on the cable.

Their model bytes, `85` and `4D`, are the vendor software's; the mice the
community has looked at answer otherwise (below).

## Model byte 0x10: the R1, and most X3s and X6s

Both X3 projects' mice announce themselves as `03 10 …`, the R1's byte, and so
does attack-shark-linux's X6; all keep their DPI block the X3's way. The vendor
software takes `10` for an R1 and would write them the R1's table; their own
software writes them the X3's.

Shark Deck starts `10` as an R1 and looks at what it holds
(`BekenR1Mouse.trueIdentity`, reads only): a DPI block with the X3's marks —
the indicator `01`, or a stage's high byte above 1, which the R1's table never
writes — is an X3's, or an X6's when slot 4 of its button block is not `3c`. It
is then driven as that mouse. Until it has answered, its DPI block goes out only
as the mouse has just reported it, and not at all with those marks: its DPI and
switches are left alone, with a message, rather than set wrong.

## What a mouse says

On input report 3, `03 <model> <event> <p1> <p2>`, unasked:

- `40 <state> <level>` every 2 s: the battery. State `00` asleep (its level
  still good), `01` awake, `02` full, `03` charging (its level means nothing
  then); from attack-shark-x3-linux and the vendor software's code, `01` and
  `03` recorded too. The level is a percentage; tenths on the R1, the X6 and the
  X3. An X3 sends none on its cable. The V6's event is `41`.
- `10 <stage>`: the DPI button.
- `50 00 <report>` within some 50 ms of a report it took; a macro's once its
  last page is in. In every recording the vendor software sends a report again
  every half second until that word comes, and Shark Deck does the same, three
  times at most; it goes by the read-back alone where no word can be heard.
- `ff ff 00`: a report turned down (attack-shark-x3-linux; in no recording of
  ours).

## Macros: one for each button

Each button keeps a macro of its own, under an id of its own. The button's bytes
name it, `12 00 <id>`, and so does the upload:

| Model | Right | Middle | Button 4 (Forward) | Button 5 (Backward) | DPI buttons |
|---|---|---|---|---|---|
| X8 PRO, X8 SE, V6 | `05` | `09` | `11` | `0d` | X8 PRO `01` |
| X11 SE | `05` | `09` | `0d` | `11` | — |
| X11, R1, X6, X3 (the slot, from 1) | `02` | `03` | `07` | `08` | R1 `04`, X6 `05` (DPI +) and `06` (DPI −) |

Recorded: button 4 on the X8 PRO, both side buttons on the X8 SE and the X11 SE
(on both, the lower slot has `0d`), and on the R1. Community projects: attack-shark-x11 plays
macros on an X11 so, attack-shark-x3-linux on an X3, through the receiver and on
the cable; attack-shark-linux captured the X6's own software giving its DPI
buttons `05` and `06`; shark-config-mac's table of the vendor's numbering, which
gives every recorded id above and the rest: right and middle on the X8s, the V6
and the X11 SE, the V6 whole. On those a button owns four ids, counted from
`01` in the button block's order (its first is the one used; a macro too long
for one runs on into the next). That project ran a macro on an R1 only, so no
one has yet played one from a right or middle button of these. The X8 PRO's DPI
button is `inferred`: no source gives it one, and `01` is the left button's,
which gets none: Shark Deck keeps it clicking.

**Shark Deck 0.3.16 and older** kept a single macro at `11` on whichever button,
sent it before the button, once, and did not wait for the mouse's word. That is
the X8 PRO's button 4; on the X11 SE it is button 5's, so its owner's macro on
button 4 never played ([issue
#8](https://github.com/alexandrewillame/shark-deck/issues/8)); on the X11, the
R1, the X6 and the X3 it is no button's.

**The exchange.** The button block first, and its word (`50 00 08`); some 500 ms
later the reports, 500 ms apart through a receiver, 200 ms on a cable; then the
word for the macro (`50 00 09`), or the whole upload again.

**The data**, then its 16-bit sum: 126 bytes, 106 on the X8 PRO.

| Byte | Content |
|---|---|
| 0 | how it plays: `00` the count's number of times, `01` until a key is pressed, `02` while its button is held |
| 4 | the count, 1–255 |
| 25 (X8 PRO: 5) | how many events follow, 50 at most (a long delay counts as one) |
| 26… (X8 PRO: 6…) | two bytes an event: the delay after it (7 bits), the top bit set on a release; then the key's usage, a modifier's too (`e1` left Shift), or `f1`–`f5` for the left, right, middle, back and forward buttons |

Shark Deck sends `00` in byte 0. The three ways were recorded on the X8 PRO (the
11-24 recording, one macro sent three times) and tried on an X3 by its owner: a
macro of one C with `00` and counts of 1, 3 and 7 typed 1, 3 and 7 letters. Both
X3 projects had taken byte 0 for a slot until then.

A delay goes to `7f`, and counts:

- 1 ms on the X8 PRO: its recordings, the vendor's "100" sent as `64`;
- 10 ms on the X11 SE: its recording pictures the vendor's editor at 10 ms an
  event, sent as `01`; on the X11, from the community driver's captures (10 ms →
  `01`, 1270 ms → `7f`); on the X3, from its owner's tests (50 ms); on the R1,
  from a macro shark-config-mac read back off one (50 ms → `05`), and `01` an
  event in its second recording, as in the X11 SE's; on the X6,
  `inferred` from those;
- 1 ms on the X8 SE and the V6: `inferred`, from shark-config-mac's table of the
  vendor's formats. The X8 SE's recording agrees: `0a 8a 0a 81` is the editor's
  default 10 with a last event of 1, as the X8 PRO's end. (Shark Deck counted
  10 ms there up to 0.3.16, so a macro would play ten times too fast.)

A longer delay goes as what is left of its blocks, then a second pair: its
blocks (200 ms where a delay counts 10 ms, 100 ms where it counts 1) and `03`.
1500 ms after pressing B is `0a 05 07 03` in 10 ms, `01 05 0f 03` in 1 ms (never
`00`: the vendor's sends at least 1). The pair counts as an event. The longest
are 50 000 ms and 25 599 ms, and an X6 or X3 macro holds ten long ones.
`ported-from-vendor`: the X11 community driver, shark-config-mac's reference
values and attack-shark-configurator agree on it, and shark-config-mac read
those very R1 bytes back off its mouse; none of our recordings has one, and
Shark Deck has not sent one to a mouse yet.

The last report's length byte is `0c` through a receiver, `40` on a cable (the
X8 PRO's cable recording; the X3's project on both).

## The others: why there is no driver yet

- **Reads need a permission mailbox.** Every read goes through feature report
  `0xA0` (`A0 <id> <len> 00 <param> 00 00 00`, wait 250 ms, GET `A0` byte 1
  = 1 means granted, then GET `<id>` at its declared length). One grant allows
  one read; refusals come in bursts with a cooldown. The community's
  hardware-verified reads were all on Linux; the X8 PRO's and the X11's
  recordings show the vendor software reading this way on Windows. Chromium cannot
  reach the configuration collection at all (it carries only constant items),
  so the browser edition never could.
- **Dangerous neighbours.** Report `0x10` enters the bootloader — the mouse
  re-enumerates as A745:0033 and stays there across replugs. Writing `0x0B`
  unpaired a receiver. `0x0C` changes the profile count. `0x07` and
  `0x22`–`0x2E` are unknown.
- **Pacing.** Over the cable every other write stalls (EPIPE) and has to be
  resent: Shark Deck sends one again 200 ms later, five times at most. Through a
  receiver, writes closer than about a second apart froze one project's link
  until a replug; the vendor software keeps half a second between them.
- **Per-model differences.** The X11 family encodes DPI by the vendor's
  table, in steps of about 42.5 with a high byte and two flag bits, set in
  pairs or apart per model (above); the X6, the X3 and the X8 PRO in 50s,
  each block its own way. The X8 PRO's 8K
  receiver speaks its own protocol (above). Bytes 3 and 4 of the DPI report
  carry angle snap / ripple on one model, ripple / angle snap on another (the
  V6), lift-off / ripple on a third (the X6, the X3). Button slots rotate between write and read on the X8 PRO.
- **Identification is shaky.** The receiver FA60 is generic (Delux and others
  use it), FA65 shared by three models; the model comes from byte 1 of the
  input report-3 frames, and most X3s and X6s send `0x10`, which is the R1's
  byte (above).

## What is known about the others

| Report | Content | Readable |
|---|---|---|
| `0x04` | DPI stages, enable mask, active stage, colours (52 bytes cable / 56 receiver), BE sum checksum | yes (mailbox) |
| `0x05` | light mode / speed / brightness / RGB, sleep (half-minutes), debounce (ms / 2) | yes |
| `0x06` | poll rate: `06 09 01 code FF−code`, 08=125 … 01=1000 (X8 PRO differs) | yes |
| `0x08` | 18 button slots `[action, mods, usage]` | yes, slot order caveats |
| `0x09` | macros, one for each button (above) | no |
| `0x0B` | firmware version | read by the vendor software (`0b 08 01 10` from the X8 PRO and the X11, `10 00` from an X3); writing it unpairs |
| `0x10` | **bootloader — never** | — |
| `0xA0` | read-permission mailbox | — |
| input 3 | `03 model event p1 p2`: battery (`40`; `41` from the V6), DPI stage (`10`), a report taken (`50`), profile (`80`) | pushed |

PIDs: X11 FA55 (cable) / FA60 (receiver); X11 SE 2125 (cable) / FA60;
X8 SE 2120 / FA60; X8 PRO 2126 / FA65 (8K receiver, the X11 PRO's and the
X3 PRO's too); X1 2111; X8 PLUS 2124; R1, X6, X3 FA61 on their cables, and
the X6 2055, X3 201B, X3 MAX 201C, X11 PRO 211D, X3 PRO 211F, V5 SE 2121,
G3 2122, G3 PRO 212C, V3 PRO 2155, V3 215A, V6 2224 (the vendor software's
table), F1 2416 and X11 PRO V2 22A9 (its web driver's). Receiver model bytes
(byte 1 of report 3): X11 55, X11 SE 07, X11 PRO BE, X11 PRO V2 A9, R1 10,
X6 85, X3 4D (most of both send 10), X3 MAX 4E, X3 PRO 01 (4F per a community
tool), X1 B1, V5 SE 03, X8 SE 02, X8 PLUS 06, X8 PRO 08, G3 04, G3 PRO 0E,
V3 EA, V3 PRO E5, V6 24, F1 16.

## Sources

The X8 PRO (receiver and cable): an owner's recordings of the vendor software
(issue #1). The X11 on its cable: another owner's recording (issue #2). The
R1, the X11 SE and the X8 SE: their owners' recordings (issues #6 and #12, #8, #10).
The V6: a community capture of the vendor software. The X6 and the X3: the
vendor software's code and captures of their own software. The rest,
provenance as the community tools report it; nothing there is ours.

- HarukaYamamoto0/attack-shark-x11-driver (MIT) — captures and protocol docs.
- HolyJoey/attack-shark-x11 (MIT) — cable and receiver checked on hardware; the
  X11's macro ids, the cable's stalls.
- KaiSta/attackSharkOnLinux (no licence file: facts only) — mailbox timing.
- Zelozzzz/dorsal `xseries.py` (MIT) — the DPI table, 310 vendor packets.
- OpenMouse mouse-protocol (AGPL-3.0: facts only) — issues #161, #171, #253;
  the X8 PRO test document attached to #171.
- lucasbrito-wdt/attack-shark-configurator (GPL-3.0: facts only) — the
  vendor software's model table and DPI table, read out of `AttackShark.exe`
  and its web driver.
- JSjuan/LinShark (GPL-3.0: facts only) — the X8 PRO's DPI in 50s to 26000.
- Ahmed5Emad/attackshark-v6-rs (no licence file: facts only) — the vendor
  software's frames on a V6, on its cable and through the receiver.
- prodmutant/Attack-Shark-X3, enthonyaraujo/attack-shark-x3-linux (MIT) — the
  X3's own software's frames, its model byte, battery and macro findings; the
  second also tried the reads and the macros on an X3
  ([issue 7](https://github.com/enthonyaraujo/attack-shark-x3-linux/issues/7),
  release 1.0.5).
- flaviotoribio/shark-config-mac (MIT) — each model's macro ids and delay unit;
  tested by its author on an R1.
- blak0p/attack-shark-linux (MIT) — the X6's own software's frames: its reset,
  switches, buttons and macros.
- grivia0/ATKsoft (MIT) — an X6 read on Linux, the battery event `41`.
- clevim/OpenSharkX11, devmarciordg/attackshark-x11-linux,
  akawazak/attack-shark-x11-community-driver, cyberps96/attack-shark-ctl (MIT);
  xb-bx/attack-shark-r1-driver (no licence file: facts only).
