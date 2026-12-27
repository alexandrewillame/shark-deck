# Third-party notices

Shark Deck is GPL-3.0-or-later (see [LICENSE](LICENSE)). It includes data
from, and was informed by, the projects below.

## Data included in Shark Deck

### sharkfin — keyboard rows Driver v4 does not describe

- Project: <https://github.com/dniminenn/sharkfin> (by JR, @dniminenn)
- Licence: GPL-3.0-or-later
- Used: the rows of 16 Attack Shark keyboards the vendor's Driver v4 3.2.20
  does not list, and the key layouts of 7 boards it draws from pictures
  rather than key grids, as imported from sharkfin's registry at commit
  `8c999ba7d44254f5206fb0ff25ed7cea6ebbb496`, kept in
  `app/scripts/data/keyboard-rows-outside-v4.json` until an owner's report
  or a newer Driver v4 replaces them. The rest of the keyboard registry comes
  from Shark Deck's own reading of Driver v4
  (`app/scripts/extract-keyboard-registry.ts`).

## Protocol references (facts only, no code copied)

Each driver's protocol document under [`docs/protocol/`](docs/protocol/) names
the sources of every fact it relies on, with their licences. Where a source
has no licence, or one that is not compatible with Shark Deck's (AGPL-3.0),
only the protocol facts it documents were used; Shark Deck's implementation is
its own.

| Source | Licence | Facts used for | Document |
|---|---|---|---|
| [sharkfin](https://github.com/dniminenn/sharkfin) `docs/PROTOCOL.md` | GPL-3.0-or-later | the yc500 command set, the 2.4 GHz receiver relay | [keyboard-yc500.md](docs/protocol/keyboard-yc500.md), [receiver-relay.md](docs/protocol/receiver-relay.md) |
| [dnim.dev](https://dnim.dev/blog/royuan-keyboard-protocol) — "ROYUAN keyboard protocol" | (article) | the yc500 command set | [keyboard-yc500.md](docs/protocol/keyboard-yc500.md) |
| [Dorsal](https://github.com/Zelozzzz/dorsal) | MIT | the Hub mice's model table and PAW3955 DPI records; the JXC protocol | [README.md](docs/protocol/README.md), [mouse-jxc.md](docs/protocol/mouse-jxc.md) |
| [lamzu-cfg](https://github.com/LeadSun/lamzu-cfg) | MIT or Apache-2.0 | the Hub mice's shortcut and macro events, a macro button's runs per press | [README.md](docs/protocol/README.md) |
| [atk-a9-driver](https://github.com/buelko/atk-a9-driver) | AGPL-3.0 — facts only | the same, and their limits | [README.md](docs/protocol/README.md) |
| [OpenMouse mouse-protocol](https://github.com/OpenMouse-Project/mouse-protocol) | AGPL-3.0 — facts only | the GearHub and JXC protocols, the Beken notes | [mouse-gearhub.md](docs/protocol/mouse-gearhub.md), [mouse-jxc.md](docs/protocol/mouse-jxc.md), [mouse-beken.md](docs/protocol/mouse-beken.md) |
| [innox2-mac](https://github.com/codewithwan/innox2-mac) | MIT | the GearHub relay and options block | [mouse-gearhub.md](docs/protocol/mouse-gearhub.md) |
| The Attack Shark X11 community tools (HarukaYamamoto0, HolyJoey, clevim, devmarciordg, akawazak, cyberps96: MIT; KaiSta, xb-bx: no licence — facts only) | as listed | the Beken notes; the X11's macro ids | [mouse-beken.md](docs/protocol/mouse-beken.md) |
| [attack-shark-linux](https://github.com/blak0p/attack-shark-linux) | MIT | the X6's own software's frames: its reset, switches, buttons and macros | [mouse-beken.md](docs/protocol/mouse-beken.md) |
| [shark-config-mac](https://github.com/flaviotoribio/shark-config-mac) | MIT | each Beken model's macro ids and delay unit | [mouse-beken.md](docs/protocol/mouse-beken.md) |
| [attack-shark-configurator](https://github.com/lucasbrito-wdt/attack-shark-configurator) `docs/protocol/` | GPL-3.0 — facts only | the vendor software's Beken model table (model bytes, PIDs), its DPI table, the X6's and the X3's DPI block, its read-back and battery scale | [mouse-beken.md](docs/protocol/mouse-beken.md) |
| [LinShark](https://github.com/JSjuan/LinShark) | GPL-3.0 — facts only | the X8 PRO's DPI in 50s to 26000 | [mouse-beken.md](docs/protocol/mouse-beken.md) |
| [attackshark-v6-rs](https://github.com/Ahmed5Emad/attackshark-v6-rs) | no licence — facts only | the vendor software's frames on a V6 | [mouse-beken.md](docs/protocol/mouse-beken.md) |
| [Attack-Shark-X3](https://github.com/prodmutant/Attack-Shark-X3), [attack-shark-x3-linux](https://github.com/enthonyaraujo/attack-shark-x3-linux) | MIT | the X3's own software's frames, its model byte, its settings read back, battery and macro findings | [mouse-beken.md](docs/protocol/mouse-beken.md) |
| [ATKsoft](https://github.com/grivia0/ATKsoft) | MIT | an X6 read on Linux, the battery event `0x41` | [mouse-beken.md](docs/protocol/mouse-beken.md) |
| [ajazz-linux](https://github.com/prasoondev/ajazz-linux) | MIT | the Shinetek keyboards' colours and commands, on another brand's | [keyboard-shinetek.md](docs/protocol/keyboard-shinetek.md) |
| [AJAZZ_AK820MAX_LINUX_DRIVER](https://github.com/AayamPokhrel/AJAZZ_AK820MAX_LINUX_DRIVER) | MIT or Apache-2.0 | the same | [keyboard-shinetek.md](docs/protocol/keyboard-shinetek.md) |
| [BrimDeck](https://github.com/MoFeng2223/BrimDeck) | Apache-2.0 | which brands' keyboards sit behind the Shinetek receiver | [keyboard-shinetek.md](docs/protocol/keyboard-shinetek.md) |
| [Octans](https://github.com/s0ng1v/Octans) | GPL-3.0 — facts only | the same | [keyboard-shinetek.md](docs/protocol/keyboard-shinetek.md) |
