# soundboard

Scene files and channel presets for the church's Behringer X32, plus a routing diagram page. It never goes on the homepage, so don't add a README.md or image.png.

- `index.html` + `main.js` draw a zoomable SVG diagram of a scene (http://localhost:3000/soundboard/). Each input strip, bus and the main LR is a row of processing blocks, from jack to fader. To the right is a send grid with one column per mix (main LR, mono, each used bus). A column runs down the page into the bus row that processes it, and each dot is a send, colored by its tap and sized by its level. Triangles on a strip's wire mark where its taps leave. Matrices get grid columns and rows too, fed by the buses and main. To the right of the grid is an outputs panel. On each strip's row, chips show the physical outputs it feeds: Out 1–16 (local XLR, also on AES50), aux outs, P16, AES, the 2-track, the USB card and FX inputs. Each chip's border is its tap color. FX units are tall blocks on their FX return pairs, and a dotted loop runs from each FX bus's chip back up to its returns. Hovering a strip traces where its signal goes (sends and outputs), and hovering a column traces what feeds it. `DESTINATIONS` in `main.js` labels what's plugged into each output; it's empty until the user says. The "Mutes" setting greys out what the scene loads muted (its own mute, engaged mute groups, DCAs). Drop a `.scn` file onto the page to view it. `scn.js` parses a scene into a model and `eq.js` computes EQ curves. Hovering a block or dot shows the scene lines behind it. The tap positions are an assumption from the X32 block diagram: mute comes before the pre-fader tap, `<-EQ` comes after a pre-EQ compressor, and `GRP` is drawn as post-fader. USB card outputs are worked out through `/config/userrout/out`, assuming values 169–184 mean Outputs 1–16: USB 1–2 carry Out 7, the Aux Mix. Still to come: more detail at high zoom (gate/compressor curves), DCAs and the remaining settings, and a scene diff.

- `master.scn` is the scene to start each week from. When it changes, push it to the board and save it as that week's scene (see below).
- `presets/NNN-Name.chn` are the channel presets in the board's library, one per slot (`NNN` is the slot, 001–100). `getpresets.mjs` writes them.
- `81626.scn` is an old copy of a weekly scene.
- `current.scn` is what `getscene.mjs` writes. It's a temporary copy of the board, so don't commit it.

## Talking to the board

The X32 is at **10.0.0.100** on the LAN (X32-03-4A-B5, firmware 4.00). It speaks OSC over UDP port 10023. If the address has changed, broadcast `/xinfo` to `10.0.0.255:10023` and the board replies with its IP.

- `node getscene.mjs [ref.scn] [out.scn]` saves the board's live state to a file. It asks for every line that `ref.scn` contains, using `/node ,s <path>`, and the board answers in the same text format as a `.scn` file. The defaults are `master.scn` → `current.scn`. Only reads.
- `node pushscene.mjs [file.scn]` sets the board to match a scene. It sends each line as `/ ,s "<scene line>"`, and the board echoes back every line it accepts, which the script checks. **This changes the live mix immediately**, so get the user's explicit go-ahead first; auto mode blocks it otherwise. Only push when nobody is relying on the sound. Before pushing, pull the board and diff it against master, so you don't overwrite changes the user made on the board.
- After a push, read the board back with `getscene.mjs` into a scratch file and diff it against master. Faders move in fixed steps, so expect small rounding like −9.9 for −10.0. The main LR fader stayed at −oo after most pushes (it did move on 2026-12-13), even though the board echoes the line; `node osc.mjs /main/st/mix/fader ,f 0.5` sets it to −10.0. Set it before saving the scene. (`osc.mjs` sends `,f` args as floats since 2026-11-29; before that they went out as strings and the board ignored them.)
- `node getpresets.mjs` replaces every file in `presets/` with the board's library. Only ch 26 and input jack 26 change while it runs, and it blanks both again from master afterwards.
- `node putpresets.mjs <files...>` saves those preset files into their slots on the board, then loads each back and checks it. Same ch 26 caveat.

- `node osc.mjs <address> [,types] [args...]` sends one message and prints the replies, for the commands below. For example: `node osc.mjs /load ,si scene 12`.
- `/soundboard-sync` (`.claude/skills/soundboard-sync/`) walks through the whole periodic sync.

Other commands that have been tested (replies end with an int, where 1 = success):
- Save the live state as a scene: `/save ,siss "scene" <slot> "<name>" ""`
- Load a scene, which also makes it the current scene: `/load ,si "scene" <slot>`
- Current scene number: `/node ,s -show/prepos/current`
- Scene slot names: `/node ,s -show/showfile/scene/NNN`
- Channel preset library entries: `/node ,s -libs/ch/NNN` gives `<n> "Name" 0 %flags 1`. There's no way to read a preset's settings directly, so load it onto a channel and read that.
- Load a preset onto a channel: `/load ,siii "libchan" <slot-1> <channel-1> <scope>`. With scope 0 nothing loads; 255 loads everything.
- Save a channel as a preset: `/save ,sisi "libchan" <slot-1> "<name>" <channel-1>`. It always writes flags `%0011111100110000`, so set them afterwards with `/-libs/ch/NNN/flags ,i <int>`.
- Delete a preset: `/delete ,si "libchan" <slot-1>`. The slot then reads `""`.
- Delete a scene: `/delete ,si "scene" <slot>` (scene indexes are the slot number itself, unlike presets; tested 2026-12-13).

Weekly scenes are named by date with underscores (e.g. `2026_10_09` in slot 11, `2026_11_01` in slot 12, `2026_12_06` in 16, `2026_12_13` in 19, `2026_12_20` in 21; 17, 18 and 20 hold old scenes). Empty slots show `""`.

## Reading .scn lines (easy to get wrong)

- `/config/chlink`: 16 entries, **one per pair of channels**. Entry 9 is ch 17/18, not ch 9. `/config/auxlink`, `buslink` and the others work the same way.
- `/ch/NN/config "name" icon color source`: the last field is the input jack number.
- `/ch/NN/preamp trim invert lowcut-on slope lowcut-freq`. **This line holds the low-cut filter, not gain or phantom power.**
- `/headamp/NNN gain phantom`: input jack N is `/headamp/(N-1)`. So gain lives with the jack, not the channel; look up the channel's source.
- `/ch/NN/eq/B type freq gain Q`. Types: LCut, LShv, PEQ, VEQ, HShv, HCut. `/ch/NN/eq ON|OFF` turns the whole EQ on or off. A band only matters while the EQ is ON.
- `/ch/NN/mix on fader main-LR-on pan mono mono-level`. The first field `ON` means **unmuted** and `OFF` means muted. The pan here is the main LR pan.
- `/ch/NN/mix/MM on level [pan tap]`: the send to bus MM. Even-numbered buses show no pan field. Buses aren't linked, so the pan on a send does nothing.
- `/ch/NN/grp %dca8 %mute6`: DCA and mute-group bits. The rightmost bit is group 1, so `%000010` = mute group 2.
- `/outputs/*/NN source tap`: source 0 is off, 1/2 Main L/R, 4–19 buses 1–16, 20–25 matrices, 26–57 direct outs of ch 1–32, 58–65 aux in 1–8. For example, 8 = bus 5 (Aux Mix) and 43 = ch 18.
- `/config/mute` shows which mute groups are switched on.

## How this board is run (decisions made with the user)

- **Most channels are muted when the scene loads**, and the operator unmutes whoever is on.
- **Mute groups change every week** depending on who's playing, so don't preserve them or flag them as problems. **Mute group 6 is the FX:** the FX send buses (13–16) are muted on purpose, and the operator switches them on only during singing. Since 2026-12-03 the FX returns (1–8) are not in the group and load unmuted, so the group alone switches the FX on and off: muting it stops new input but lets reverb and delay tails ring out instead of cutting them off.
- **Every in-use channel sends 0.0 POST to the Aux Mix (bus 5).** The Aux Mix feeds the hallway, the stream and the 2-track USB recording. Crowd Mic (ch 25) is deliberately PRE at −16.5: on 2026-11-29 a drifted +5.0 made it ring and buzz through the Aux Mix (the hallway speakers), and the user lowered it to −16.5 on 2026-11-30. When copying settings from the board into master, set any Aux Mix send that has drifted back to 0.0.
- **FX send levels set how much effect each source gets:** vocals −15 (FX1 plate) and −20 (FX4 vocal delay, bus 16), acoustic instruments −8.5 (FX2 hall), drums −18/−24 (FX3 vintage reverb), choir −20. Speech, bass, electric guitar (LP-Guitar) and keys stay dry, on the assumption that the keys patches and guitar pedals carry their own reverb; check that before changing it.
- **The reverb is mainly for the Aux Mix.** The sanctuary has plenty of natural reverb, but the hallway and livestream (both Aux Mix) sound very dry (user, 2026-12-03). Even so, the user chose to keep the FX returns feeding the main LR and the Aux Mix equally (both 0.0) rather than favoring the Aux Mix, so don't suggest that again unless asked.
- **Reverb settings (2026-12-03, on the board 2026-12-05):** low cuts at 196 Hz (vocal plate) and 155 Hz (hall, drum reverb) to keep mud out (the board snaps to these steps). The drum reverb's high cut can't go below 10 kHz, so it's at 10k and the Drum FX returns' EQ is on (−4 dB shelf above 4.85 kHz) to darken the e-kit cymbal tails. Hall output level 0 dB (it was +9.5 dB, which made up for −18 sends and risked overloading the effect), with the acoustic sends raised from −18 to −8.5 to match. In the `/fx/N/par` lines for PLAT, HALL and VREV, field 6 is the output level, 7 the low cut and 8 the high cut (checked against the FX2 screen on 2026-12-05).
- **Vocal delay (added 2026-12-03, on the board 2026-12-05):** a short echo under the vocal plate, for depth on the dry Aux Mix without more wash. Singers send −20 to bus 16 (Vocal Delay), which feeds FX4, a Stereo Delay (DLY); its returns 7/8 (Vox Delay L/R) go to the main LR and 0.0 POST to the Aux Mix like the reverbs. Settings: mix 100%, time 135 ms, mode ST, factors 1/1, offset L/R 15 ms, low cut 196 Hz, high cut 5 kHz, feedback 16% each side, filtered at 196 Hz and 4.1 kHz. `/fx/4/par` fields in order: mix, time, mode, factor L, factor R, offset, low cut, high cut, feed low cut, feed L, feed R, feed high cut. Not yet tuned by ear on the stream; adjust on the board and read it back.
- **Changes from week to week, so don't copy them into master unless asked:** who's on which vocal channel, faders, monitor sends, mute groups, the bass player's settings.
- **Things that belong in master:** a mic's EQ when the user has tuned it on the board (they EQ by hand; pull it from the board afterwards), channel layout changes, new instruments, cleanups.
- Bus names: 1 MON L, 2 MON R (separate wedge mixes, not a stereo pair), 3 PIANO AVIOM, 4 DRUMS AVIOM, 5 Aux Mix, 8 Sub Woofers, 9 Vocal Aviom, 13–15 Vocal/Music/Drum FX, 16 Vocal Delay.
- **Some jacks are dead, so some inputs have been moved:** Cello comes in on input 31 and Bass on 32 (so ch 31/32 are labelled "DO NOT USE"), and Piano High is on input 14. Inputs 11 and 13 are unused.
- LP-Guitar is now one mono channel on ch 17, and ch 18 is blank. Its input gain (jack 17) went from +30 to +4 on the board on 2026-12-20, kept in master and its preset. Djembe is on ch 23.
- The Aviom personal monitors (P16 outputs, AN-16i on several XLR outs) will be replaced with Behringer P16s, but on 2026-11-02 the user was told to wait a few more weeks: keep the Aviom system working until the user says otherwise. P16 output changes made on the board belong in master.
- Cello's high shelf is a −4.75 dB cut at 5.57 kHz, which Ryan (the worship leader) and the team set on the board on Sunday 2026-11-01. On 2026-11-02 master's stale +9.5 boost (lowered to +3) overwrote it by mistake. On 2026-11-03 it was restored in master and the Cello preset, and on 2026-11-29 on the board too (scene 13 and preset 038). EQ the team set on the board during a service is deliberate tuning, so ask before overwriting it. Neither piano mic has a low cut: Piano High's was switched off on the board and kept on 2026-11-29. That day the piano gains went up to +34/+40.5, but they fed back as soon as the piano mics were unmuted, so on 2026-11-30 master and the Piano high preset went down to Piano Low +27.5, Piano High +32. The user plans to try different mic placement the next time there's a pianist. On 2026-12-13 the Cello gain was turned down on the board from +40 to +35 and the user kept it in master and the Cello preset. Violin's low cut is 149 Hz, below its open G (196 Hz).
- **Gates on Piano Low/High and Cello are deliberate:** those are condenser mics, and the gates silence room noise between pieces. Their thresholds are about −60 with ~1 s release, so they close only near silence.
- **The drums are electronic (Roland TD-27KV2):** ch 15 is the kit's drum output and ch 16 its cymbal output, both line level, so they need no low cut or bleed handling.
- **The subwoofer amp's crossover is in the London DSP**, so bus 8 needs no high cut on the board. Only low sources send to it; Piano High and Cymbals don't.
- The speech mics' (ch 1/2) deep, wide EQ cuts came from the October 2026 ring-out. Leave them unless the user says voices sound thin. On 2026-11-29 Sergei's (ch 2) were made shallower on the board (340 Hz −14.2, 1.72 kHz −5.25, 3.94 kHz −5.0) and the user kept that in master and his preset. On 2026-12-06 they were retuned on the board again (340 Hz −13.5; 1.84 kHz −7.5, Q 3.4; 3.94 kHz −2.25) and kept in master and his preset. On 2026-12-20 the Elders Mic's (ch 1) were made shallower on the board too (182 Hz −6.5; 390 Hz −8.25; 1.6 kHz −4.75, Q 1.7; 4.22 kHz −2.5, Q 1.5) and kept in master and its preset.
- Unused FX 5–8 and matrices have leftover settings but feed nothing. Clearing them wouldn't change the sound, so it isn't worth doing unless they get in the way.
- USB card routing block 3 is set to `UIN17-24`, which looks odd, but nobody knows whether it matters. Leave it alone.
- Unused channels and buses should be fully blank: copy them from an untouched one such as ch 26 or bus 10.

## Wireless mics (Shure SLX-D)

- Five receivers on the LAN, reached only through Shure's apps (their ESTA/ACN protocol; TCP 2202 is closed): SLXD4+ "Pastor" (G57, 10.0.0.195) and four SLXD4D (G58): 10.0.0.158 3 Ryan / 4 White, 10.0.0.156 5 Blue / 6 Red, 10.0.0.197 7Yellow / 8Orange, 10.0.0.180 9Guitar / 10Violin. All on group 1 frequencies.
- 2026-11-30: firmware updated with Shure Update Utility (SUU) to the Feb 2026 release: SLXD4+ 2.0.25.1 → 2.0.38.9 (Wireless Workbench 7.9 had rejected the old one), SLXD4D 1.1.2.0 → 1.4.7.0. Names and frequencies survived. The user picked the February release over one released that same day. The SLXD4D receivers host the 1.4.7.0 transmitter firmware, and the user updated the SLXD2 handhelds over IR from each receiver (Device Configuration → Advanced Options → Tx Firmware Update). Workbench can't show a transmitter's firmware version; the transmitter's own About screen does.
- The Pastor pack is an SLXD1+ (SN 6FA12609886) on 2.0.25.2 and stays there for now; it links fine with the receiver on 2.0.38.9 (same 2.0 major.minor). G57 is the receiver's native SLX-D+ band (G58/H55/J52 are the legacy SLX-D bands it can switch to), so the band isn't the problem. SUU 2.8.18 only knows how to host legacy SLX-D transmitter firmware ("SLX-DTx") on an SLXD4+: its log sets the SLXD4+ hosted-firmware key to empty, and the only file it offers is the legacy 1.4.7.0. At 15:29 on 2026-11-30 that legacy file was sent, so the receiver now hosts SLX-DTx 1.4.7.0 and answers an SLXD1+ update with "Fail Firmware Mismatch" (before that: "No hosted firmware"). That's harmless and would only be used by a legacy SLXD1/SLXD2 pack. SUU's log is in ~/Documents/Shure/LogFiles/SUULog_*. Ask Shure support how to get SLXD1+ firmware (downloaded as 2.0.38.3 "SLXDeTx-REV2") onto the receiver.
- Wireless Workbench and SUU fight over discovery: only one of them sees the receivers at a time, so quit one before using the other. SUU's network interface must be en0. Both apps ignore background clicks, so driving them needs full-screen control.
- 10.0.0.101/.102 are Epson projectors.

## Presets

- In the `/load` scope argument, the low 6 bits pick sections: 1 input gain and low cut, 2 config (name, icon, color), 4 gate (probably; untested), 8 compressor, 16 EQ, 32 sends. Whether a preset's stored flags use the same bits is unknown: Sydney's are `%…010100`, yet loading her preset on the board sets the channel name. Most presets have `%0011111100110100`. Keep each preset's flags when rewriting it.
- The gain always loads with a preset, onto the channel's input jack. Files say `/headamp/025` because they're read through ch 26.
- "empty" presets fill most unused slots; slot 29 is truly empty (a duplicate Peter was deleted). Slot 7 is John, a new singer on 2026-12-06, saved from Dave Powell's settings until his own get tuned.
- Ch 7 "Dave" is Dave Powell (preset 013).
- When master changes a channel, update the matching preset's gain, low cut, gate, compressor, EQ and Aux Mix send to match (names, faders and monitor sends stay per person). Every preset sends 0.0 to the Aux Mix.
- Loading a preset sets the channel's mute and fader from the preset's `/mix` line (seen 2026-11-29: Liberty's muted preset loaded muted). **Singer presets are saved unmuted** (`/mix ON`), so a singer is live as soon as they're loaded; the user decided this on 2026-11-29. The scene itself still loads with channels muted. Mark Bass was saved muted like the rest of master.
