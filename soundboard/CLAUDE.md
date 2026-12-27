# soundboard

Scenes and channel presets for the church's Behringer X32, tools that talk to it, and a page that draws a scene's signal flow. It never goes on the homepage, so don't add a README.md or image.png.

Keep this file to rules, current settings with their reasons, and commands. Measurements go in `MEASUREMENTS.md` (wedges, piano mics, mains, room, and the Python scripts); the Shure wireless mics are in `WIRELESS.md`. `/soundboard-sync` walks through the weekly sync.

## Files

- `master.scn`: the scene each week starts from. When it changes, push it to the board and save it as that week's scene.
- `presets/NNN-Name.chn`: the board's channel library, one file per slot (001–100).
- `scenes/NN-name.scn`: all 23 scenes that were on the board on 2026-12-23, by the slot they were in then. Most have since been deleted from the board. Newer ones are just `scenes/<name>.scn`.
- `current.scn`: a temporary copy of the board from `getscene.mjs`. Don't commit it.
- `index.html`, `main.js`, `scn.js` (parses a scene), `eq.js` (EQ curves), `routing.js` (what feeds what): the page. Test with `node --test routing.test.mjs`.

## Signal flow page

http://localhost:3000/soundboard/ draws `master.scn` as it is, so it needs no update when master changes. The scene menu also lists the other scenes on the board; the older backups are left out on purpose. Any `.scn` file can be dropped onto the page.

- Each input is a row of blocks from left to right, then its direct outputs, then a grid of dots for its sends. Mixes run down the columns to their own strips and outputs at the bottom. Bypassed stages and unused strips aren't drawn, and a matching stereo pair shares one row.
- Clicking a strip pins its trace; Signal path lists its branches. A button appears when a channel's Aux Mix send isn't what's described below (`auxChecks`). The Guide explains the rest.
- **Assumptions, not checked on the board:** mute comes before the pre-fader tap, `<-EQ` comes after a pre-EQ compressor, `GRP` is post-fader, and each knee step is about 2 dB. USB card outputs assume values 169–184 in `/config/userrout/out` mean Outputs 1–16.

## Talking to the board

The X32 is at **10.0.0.100** (X32-03-4A-B5, firmware 4.00), OSC over UDP port 10023. If the address has changed, broadcast `/xinfo` to `10.0.0.255:10023` and it replies with its IP.

- `node getscene.mjs [ref.scn] [out.scn]` saves the live state (defaults `master.scn` → `current.scn`). Only reads.
- `node pushscene.mjs [file.scn]` sets the board to match a scene. **It changes the live mix immediately:** get Andrew's explicit go-ahead, only push when nobody is relying on the sound, and diff the board against master first so his changes on it aren't lost.
  - Read the board back afterwards and diff it. Faders move in fixed steps, so −9.9 for −10.0 is fine.
  - The main LR fader usually stays at −oo after a push, even though the board echoes the line. `node osc.mjs /main/st/mix/fader ,f 0.5` sets it to −10.0. Do that before saving the scene.
- `node getpresets.mjs` replaces every file in `presets/` with the board's library. `node putpresets.mjs <files...>` writes files into their slots and checks each. Both use ch 26 and input jack 26, and blank them afterwards.
- `node osc.mjs <address> [,types] [args...]` sends one message and prints the replies. Tested messages (a final 1 means success):

| Task | Message |
| --- | --- |
| Current scene number | `/node ,s -show/prepos/current` |
| Name of a scene slot (empty is `""`) | `/node ,s -show/showfile/scene/NNN` |
| Save the live state as a scene | `/save ,siss scene <slot> <name> ""` |
| Load a scene | `/load ,si scene <slot>` |
| Copy a stored scene, leaving the live mix alone | `/copy ,sii scene <from> <to>` |
| Delete a scene | `/delete ,si scene <slot>` |
| Preset name and flags | `/node ,s -libs/ch/NNN` |
| Load a preset onto a channel | `/load ,siii libchan <slot-1> <channel-1> <scope>` |
| Save a channel as a preset | `/save ,sisi libchan <slot-1> <name> <channel-1>` |
| Set a preset's flags | `/-libs/ch/NNN/flags ,i <int>` |
| Delete a preset | `/delete ,si libchan <slot-1>` |

**Two protections limit what a scene load changes. Leave them on.** `/-prefs/safe_masterlevels` (1) keeps the main LR fader where it is. `/-show/showfile/show/chan32` (128) leaves ch 24 alone, except some of its send tap points. To read stored scenes accurately, get the amps turned off, set both to 0, load and pull each scene, then load the current one again and set them back to 1 and 128.

Weekly scenes are named by date (`2026_12_23`), each in the next empty slot. As of 2026-12-27: `2026_12_13` in slot 0, `2026_12_20` in 1, `2026_12_23` in 2, `2026_12_27` in 3.

## Reading .scn lines (easy to get wrong)

- `/config/chlink`: 16 entries, **one per pair of channels**. Entry 9 is ch 17/18, not ch 9. `auxlink`, `buslink` and the others work the same way.
- `/config/mute`: which mute groups are switched on.
- `/headamp/NNN gain phantom`: input jack N is `/headamp/(N-1)`. Gain belongs to the jack, not the channel, so look up the channel's source.
- `/ch/NN/config "name" icon color source`: the last field is the input jack.
- `/ch/NN/preamp trim invert lowcut-on slope lowcut-freq`: **the low cut, not gain or phantom power.**
- `/ch/NN/eq/B type freq gain Q`: LCut, LShv, PEQ, VEQ, HShv or HCut. Bands only matter while `/ch/NN/eq` is ON.
- `/ch/NN/mix on fader main-LR-on pan mono mono-level`: `ON` means **unmuted**. The pan is the main LR pan.
- `/ch/NN/mix/MM on level [pan tap]`: the send to bus MM. Even buses list no pan or tap; they share the odd one's. Buses aren't linked, so the pan does nothing.
- `/ch/NN/grp %dca8 %mute6`: the rightmost bit is group 1, so `%000010` is mute group 2.
- `/outputs/*/NN source tap`: 0 is off, 1/2 Main L/R, 4–19 buses 1–16, 20–25 matrices, 26–57 direct outs of ch 1–32, 58–65 aux in 1–8. So 8 is the Aux Mix and 43 is ch 18.
- `/fx/N/par` for PLAT, HALL and VREV: field 6 is output level, 7 low cut, 8 high cut. For DLY: mix, time, mode, factor L, factor R, offset, low cut, high cut, feed low cut, feed L, feed R, feed high cut.

## How this board is run (decided with Andrew)

### Master and the week
- **Changes weekly, so don't copy into master unless asked:** who's on which vocal channel, faders, monitor sends, mute groups, the bass player's settings.
- **Belongs in master:** EQ tuned by hand on the board, layout changes, new instruments, P16 outputs, cleanups.
- EQ the team set during a service is deliberate. Ask before overwriting it.
- Most channels load muted, and the operator unmutes whoever is on.

### Layout
- Buses: 1 MON L, 2 MON R (separate wedge mixes, not a stereo pair), 5 Aux Mix, 8 Sub Woofers, 13–15 Vocal/Music/Drum FX, 16 Vocal Delay. The rest are blank.
- Some jacks are dead, so inputs were moved: Cello is on jack 31, Bass on 32 and Piano High on 14. Ch 31/32 are labelled "DO NOT USE", with no jack and no main LR, so unmuting one can't double them. Jacks 11 and 13 are unused.
- Ch 7 "Dave" is Dave Powell. LP-Guitar is mono on ch 17, and Djembe is on ch 23.
- The drums are electronic (Roland TD-27KV2): ch 15 is the drum output (kick, snare, toms) and 16 the cymbals, both line level, so no low cut or bleed handling. Ch 16 also carries the module's simulated overhead mics, on kits 76, 77, 81, 90 and Roland's presets.
- Bluetooth L/R (aux 3/4) are linked, so turning one off the main LR turns off both. The Mac's left arrives on Bluetooth R; use the Mac's channels to pick a side.
- Keep unused channels and buses fully blank, copied from ch 26 or bus 10.
- **Leave alone:** the P16 blocks in the AES50 routing, USB card block 3 (`UIN17-24`, odd but unexplained), and leftover settings in FX 5–8 and Matrices 2–6, which feed nothing.

### Aux Mix, monitors and subs
- **Every in-use channel sends 0.0 POST to the Aux Mix (bus 5),** which feeds the stream, the 2-track USB recording and, through Matrix 1, the hallway. Set drifted sends back to 0.0, except the ones Andrew chose to keep on 2026-12-27: Elders Mic +6.8, Piano Low −1.8 and Piano High −2.0. Crowd Mic (ch 25) is deliberately PRE at −16.5, because at +5.0 it rang in the hallway speakers.
- **The hallway has its own volume and EQ on Matrix 1** (in master since 2026-12-27), so it can be adjusted without changing the stream. The Aux Mix sends to it at 0.0 PRE, so the Aux Mix fader doesn't move the hallway, but the Aux Mix's EQ and limiter still apply. It goes out Aux Out 1, tapped POST so the matrix fader works. Muting Matrix 1 on 2026-12-27 silenced the hallway, so Aux Out 1 is the right jack.
  - Its compressor is firm on purpose, to keep speech and music at a similar level: 4:1 at −42, which took off about 10 dB with the full band playing.
  - Andrew set the EQ (+5.5 dB at 8 kHz) and fader (+1.5) by ear that day and plans to refine the EQ with the UMIK-1.
- Personal monitors are Behringer P16s, all fed `<-EQ+M`: before the EQ, and silent when the channel is muted. Plain `<-EQ` would keep muted channels, if that ever turns out to be annoying. The old Aviom system is gone. P16 16 carries Sarah G (as well as 14) since 2026-12-27, because 14 is dead on her unit; point it back at ch 8 (source 33) once that's fixed.
- MON R points at Ryan, the worship leader, who mostly needs the other singers and the drums. Both wedges' EQs correct measured problems, so don't flatten them.
- The subs' crossover is in the London DSP, so bus 8 needs no high cut. Only low sources feed it, not Piano High or Cymbals: the overheads in Cymbals would add a quieter second copy of the kick and toms, which ch 15 already sends.
- The main LR EQ stays off, and the subs' polarity stays as it is. Both were tested.

### Effects
- **Mute group 6 is the FX.** It mutes the send buses (13–16), and the operator opens them only during singing. The returns aren't in the group, so tails ring out.
- Send levels: vocals −15 (FX1 plate) and −20 (FX4 delay), acoustic instruments −8.5 (FX2 hall), drums −18/−24 (FX3 vintage), choir −20. Speech, bass, LP-Guitar and keys stay dry, assuming the keys and pedals bring their own reverb; check that before changing it.
- The reverb is mainly for the Aux Mix, which is very dry; the sanctuary has plenty of its own. Andrew still wants the returns feeding the main LR and Aux Mix equally (0.0), so don't suggest otherwise.
- Low cuts at 196 Hz (plate) and 155 Hz (hall, drums) keep mud out. The drum reverb's high cut can't go below 10 kHz, so its returns have a −4 dB shelf at 4.85 kHz for the e-kit's cymbal tails. Keep the hall's output at 0 dB; it was +9.5, which risked overloading the effect.
- The vocal delay adds depth without more wash: 135 ms, 16% feedback, 196 Hz to 5 kHz. It hasn't been tuned by ear on the stream yet.

### Channels
- **Speech mics (ch 1/2):** the deep EQ cuts came from an October 2026 ring-out and have been made shallower by hand since. Leave them unless voices sound thin. Every speaker's compressor comes after the EQ, so the frequencies being cut don't set it off.
- **Piano (ch 12/13):**
  - Gains are +27.5 and +32. At +34/+40.5 they fed back as soon as they were unmuted.
  - Both gates only quiet the room between pieces: −62, 12 dB, 1.5 s release. More range or a faster release cuts off held chords.
  - Both compressors are 2:1 at −28 with no makeup. EQ is off.
  - Piano High has a 101 Hz low cut, because bass is what it picks up most from the speakers. Piano Low covers the low notes and has none.
- **Cello (ch 11):** gain +35. The gate (−60.5) is deliberate, for room noise. The −4.75 dB shelf at 5.57 kHz was set by Ryan and the team; an old boost overwrote it once by mistake.
- **Violin (ch 10):** the low cut is 149 Hz, below its open G (196 Hz).
- **Drums (ch 15):** the compressor listens to the full signal: −24, 3:1, 20 ms attack, 124 ms release, about 4 dB off the loudest hits with the band playing. The old settings listened only around 2.4 kHz and did almost nothing; ch 16's still do.
- **Bass (ch 14):** the compressor's release is 124 ms in master and every bass preset. At 9 ms it was shorter than one cycle of a low E, which can add grit.
- **LP-Guitar (ch 17):** gain +4, down from +30 on 2026-12-20.

## Presets

- When master changes a channel, update the matching preset's gain, low cut, gate, compressor, EQ and Aux Mix send (0.0, or the exceptions above). Names, faders, monitor sends and flags stay as they are.
- **Singer presets are saved unmuted,** so a singer is live as soon as they're loaded. Loading a preset sets the channel's mute and fader. Mark Bass is saved muted.
- Gain always loads too, onto the channel's jack. Files say `/headamp/025` because they're read through ch 26.
- There's no way to read a preset directly, only by loading it onto a channel.
- `/load` scope bits: 1 gain and low cut, 2 name, icon and color, 4 gate (probably), 8 compressor, 16 EQ, 32 sends; 255 loads everything and 0 nothing. It's unknown whether a preset's stored flags use the same bits. Saving always writes `%0011111100110000`, so set the flags again afterwards; most presets have `%0011111100110100`.
- "empty" presets fill most unused slots, and slot 29 is truly empty. Slot 7 (John) is a copy of Dave Powell's until his own gets tuned.
