# Measurements

What was measured in the sanctuary on 2026-12-23 with a UMIK-1, and how to do it again. The settings that came out of it are in `master.scn`. Decisions are in `CLAUDE.md`.

## Before measuring

- The scripts change the live board and put every setting back afterwards. Run them only when nobody is relying on the sound, and in a quiet room. The building has a steady hum near 120 Hz.
- Sound comes from the Mac over Bluetooth. The Mac's left channel arrives on the board's "Bluetooth R" input.
- The Bluetooth adapter plays about 0.3% slow and wanders from sweep to sweep. `wedge.py` corrects each sweep for that; a plain deconvolution smears.
- Point the UMIK-1 at the speaker from ear height, to match its 0° calibration file.
- `.wav` recordings stay on Andrew's Mac (not in git). Results are saved next to them as `.json`.

## Scripts

| Script | What it does |
| --- | --- |
| `wedge.py NAME --bus 2 --eq off --send -3 --level -6` | Sweeps one wedge with its EQ bypassed and the other speakers muted. These levels gave about 75 dB SPL at 8 ft with the Mac's volume at 100. `--cues` speaks instructions and measures several spots. `--analyze NAME` reworks a recording without sound. |
| `wedgeEq.py NAMES...` | Averages spots and suggests an EQ. Its treble cuts come out too heavy, so treat it as a starting point. |
| `wedgeCompare.py --bus 2` | Plays the Mac's audio through a wedge, switching every 15 s between master's EQ ("old") and the board's ("new"). |
| `wedgeFeedback.py NAME --ch 3 --bus 2` | Raises a live mic in a wedge step by step, with a noise burst each time, and mutes it when a tone builds. |
| `piano.py NAME --clip 1` | Records 13 s of the dry piano mics to the board's USB stick, with spoken instructions (1 loud, 2 normal). Without `--clip` it runs a longer set of steps. |
| `pianoListen.py` | Replays those clips through ch 12/13 and the mains with different settings, listed at the top of the file. |
| `pianoFeedback.py NAME` | Measures feedback and spill for the piano mics. |
| `house.py` | Sweeps the mains and subs from a seat, separately and together. |
| `decay.py NAME ...` | Works out decay times and echoes from the `house.py` sweeps. `decayData.py` turns them into the data in `house/decay.html`. |

The piano scripts use the board's USB player, which loads a file by name: `/-stat/tape/file ,s "/R_….wav"`. `/-stat/tape/state` is 0 stop, 2 play, 4 record, 5 fast-forward. Fast-forward lands unpredictably (the same burst landed 40 s apart), so replay short files instead of seeking. As a channel source, 39 and 40 are USB L and R.

## Wedges

Two passive Renkus-Heinz TRX81/9 (8-inch two-way, rated 80 Hz–20 kHz). Both were averaged over five spots with no EQ:

| | Measured | EQ in master |
| --- | --- | --- |
| MON L (bus 1) | −4 to −5 dB at 250–400 Hz, +2.5 at 0.8–1 kHz, −3 at 1.6 kHz, +2 at 6–10 kHz | low cut 80 Hz, −1.5 at 143, +2.5 at 340, −3 at 863, +1.5 at 1.84k, −2.5 at 7.6k |
| MON R (bus 2) | +4 at 160 Hz, +2 at 0.8–1.3 kHz, −5 at 2 kHz, +2 at 6–10 kHz | low cut 80 Hz, −4 at 164, −2.5 at 1.06k, +3 at 2.11k, −2.5 at 7.6k |

- MON L's 250–400 Hz dip isn't in MON R, so it's probably where the wedge sits. Measure again if it moves. MON R has a narrow dip at 500 Hz that was left alone.
- Andrew preferred MON R's new EQ to the old one on music. He kept MON L's without comparing.
- He tried low cuts of 80, 100 and 120 Hz at both wedges with the mains and subs playing. All sounded fine, so they stay at 80. If the stage gets muddy with a full band, raise that first.
- MON L measured about 3.5 dB louder than MON R at the same settings, though the mic distance may have differed.
- Feedback, with Ryan's mic (ch 3) at the singer's spot and everything else muted: MON R didn't ring up to 12 dB above his usual send, nor MON L up to 10 dB above its usual +9.3, which is as far as the send and bus fader go. (The first MON R run, `fb_monR_1`, had no noise bursts.) Andrew has never had feedback from the wedges or the wireless SM58s, so the exact limit wasn't worth finding.
- A wireless mic that's on reads about −88 dB on the board in a quiet room, and one that's off about −98.
- Pictures for the sound team: `changes_2026_12_23.png` (wedges and piano, before and after) and `monitor_eq_2026_12_23.png` (the wedge EQ settings, 2026_12_20 against 2026_12_23).

## Piano mics

Two SM137s, with the lid opened further and the high mic moved that day.

- Andrew's loudest hit peaked at −13 dBFS at gains of +27.5 and +32. His normal playing has a median of −36.
- The compressor (2:1 at −28) takes up to about 4 dB off the hardest hits and under 1 dB off normal playing. At −20 it did almost nothing.
- The old gate on the low mic shut off held chords about 9 s into the fade.
- Through the mains, he heard no difference between the old and new gate and compressor, or between no EQ, −4 dB at 221 Hz and −4 dB at 2.8 kHz, so he left the choice to Claude.
- **Feedback** (`piano/fb_piano_1.json`; both mics open into the mains and subs, gates and compressors off, empty room): no ringing up to 6 dB over the usual faders (−6.4/−6.8, main −10). 262 and 331 Hz rose 2–3 dB near the top, so they may ring first.
- **Spill:** the mains come back through each piano mic about 17–20 dB down at 40–150 Hz, 25 down at 150–600 Hz and 35–40 down above that. Stage sound of 80 dB SPL per band at the piano should read about −39 to −47 on these mics (an estimate).

## Mains and subs

Measured from seven seats downstairs (`house/*.json`).

- Both mains work and are the right way round. Seats differ by about ±2 dB from 160 Hz to 10 kHz (±1.2 dB overall from 500 Hz to 4 kHz). Front left gets 3 dB more above 10 kHz.
- Bass varies more, as rooms do: at 63–112 Hz, front right is about 4.5 dB over the average and back right 6 under. The subs carry everything below about 90 Hz.
- Flipping the subs' polarity (output 14) helped some seats near 100 Hz and hurt others, about zero on average, so it was left alone.
- On average, 125–500 Hz measured about 3–6 dB above the 1 kHz area and 2–6 kHz about 2–4 dB below it. Andrew compared no EQ, −3 dB at 200 Hz (Q 0.8), and that plus +2 dB at 3 kHz (Q 1.2) on his own music, twice each. They all sounded the same to him, so the main EQ stays off.
- **Balconies:** all three are 2–3 dB quieter than downstairs from 500 Hz to 4 kHz and 4–6 dB quieter from 2.5 to 10 kHz, so a bit less crisp. The rear one also has less bass (about 10 dB down at 90–112 Hz, with a wall right behind its one row), and few people sit there. The board has one feed for the whole room, so a balcony-only fix would have to be made in the London DSP.
- A faint sweep Andrew heard from the sound room during the subs-only sweeps isn't in any recording. It was probably the headphones, whose source is the main LR.

## Room

- An octagon about 80 ft across. The vaulted ceiling is about 25 ft at the walls and 40 in the middle, about 30 on average (Andrew's rough estimates).
- 86 painted panels, about 2×4 ft and 2 in thick, mostly on the wall opposite the stage. That's about 690 sq ft, roughly 4% of the room's surfaces. A damaged one shows stiff yellow foam with tiny bubbles, not fiberglass, so they probably absorb little in the low mids. Their make and fire rating aren't known.
- **Decay (RT60), empty, ten seats, nearly the same at each:**

  | 63 Hz | 125 | 250–500 | 1k | 2k | 4k | 8k |
  | --- | --- | --- | --- | --- | --- | --- |
  | 1.65 s | 1.2 | 1.5 | 1.3 | 1.2 | 1.1 | 0.7 |

  63 and 125 Hz are less certain.
- Clarity (C50) is about 0 dB at 125–500 Hz and +2 to +4 at 1–4 kHz.
- No strong separate echoes. The nearest are arrivals 41–50 ms late and 6–10 dB down at `mid_1`, `middle_right` and `back_left`. The sound came from the mains, so echoes of sounds made on stage weren't tested.
- By Sabine's formula, reaching 1.2 s in the low mids would take about 1,400 more sq ft of 4-inch panel.
- `house/decay.html` shows decay, clarity and reflections by seat, with a panel calculator.
