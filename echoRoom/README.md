Echo Room - Mapping a room from the echoes of speaker ticks

The speakers tick in turn, a few times a second, while you wave the UMIK-1 around the room. Each flat surface acts like a mirror, so it makes a mirror image of each speaker on its far side. Those images don't move, so every tick gives the distance from the mic to fixed beacons. The plan is to solve for the mic's path and the beacons together, which gives the walls, with nothing measured by hand.

So far: recording, clock correction, echo tracks, and a first solver for the walls and the mic's path, with a 3D view.

## Recording

It uses four sound sources: the two Logitech speakers (on the headphone jack) and the MacBook's own left and right speakers. They play through one 4-channel device, so they share a clock. Make that device once:

```
swift aggregate.swift create
```

It appears in Audio MIDI Setup as "EchoRoom" and stays until `swift aggregate.swift remove`. The Logitechs are channels 1–2 and set the clock; the Mac speakers are channels 3–4, drift-corrected to match. `record.py --speakers logitech` (or `mac`) still records with one pair.

```
python3 record.py office
```

Point the mic straight up the whole time, as its 90° calibration assumes.

1. Press Enter, then hold the mic's tip against the left Logitech speaker's grille (the left channel, which ticks first). Hold it still until the beeps.
2. Two level beeps: move it to the MacBook's left speaker grille (left of the keyboard) and hold still until the next beeps. This measures the Mac speakers' extra delay (about 15 ms of processing) and where they sit.
3. Rising beeps: wander for two minutes at a slow walk, high and low and near each wall. Hold the mic at arm's length, and keep your body out from between the mic and the speakers. Your body is a big reflector, and it blocks the direct sound.
4. Falling beeps: put the mic back on the left Logitech speaker the same way, and hold still until it finishes.

The analysis runs as soon as the recording ends and prints any PROBLEM lines, so you know whether to redo the take before you put the mic down. It checks for:

- **Still ticks:** how many ticks in each hold sat steady on the speaker. A few fumbled ones are fine.
- **Speaker:** which speaker the mic was held on. The right one works too.
- **End vs start:** how far the end placement was from the start one. More than 3 cm skews the distances.
- **Two ways:** the left speaker to Mac distance, measured from each end. More than 6 cm apart means the Mac hold went wrong.
- **Noisy ticks:** ticks spoiled by barking or talking, shown in red in the viewer.
- **Clipping.**

The mic and the speakers run on separate clocks, about 36 ppm apart here. That's 1.5 m of apparent distance over two minutes, and the latency also changes by a few ms from run to run. The holds at both ends measure both, and the fit ignores ticks where the mic wasn't steady.

To look at the result, open http://localhost:3000/echoRoom/: one column per tick, path length going up, brightness = echo strength. "Remove static" subtracts what stays put, and "extra path after direct" lines every column up on the direct sound. `python3 analyze.py NAME` reruns the analysis.

`python3 simulate.py [NAME] [--messy] [--wrong] [--yaw DEG] [--mac]` makes a fake recording in a known 3.6 × 3.0 × 2.5 m room, and the viewer shows the true direct distance as a dashed line. `--messy` adds barking, late and wobbly holds, and an end placement 1 cm off. `--wrong` holds the mic on the right speaker, and `--yaw` turns the speakers to the walls. `--mac` adds the MacBook's speakers, 35 cm in front of the Logitechs and 20 cm lower.

## Solving

```
python3 solve.py office
```

### With the Mac speakers (`solve3.py`)

Set the speakers up like this:

- The laptop flat on the desk: its speakers' line is taken as level.
- One Logitech **up high**, about a meter above the desk (on a shelf, or the floor lamp).
- The other one at desk height or on the floor, **not in line with the laptop's speakers**: half a meter or more in front of or behind that line.

Any four speakers that aren't near one plane place the mic at one point in 3D; four in one plane only place it up to a mirror image across that plane. With all four at desk height, that plane is the desk's, the mic crosses it all the time, and the cluttered office's echoes couldn't settle which side it was on. With the lamp speaker up high and the other Logitech in line with the laptop's speakers, the four still share a plane, a steep one through the desk line and the lamp. In simulation that leaves 99% of ticks unsure, against 12% with the desk speaker 0.6 m in front of the line.

1. **The speakers.** The holds measure the left speaker to the others and the Mac's left speaker to the others. That places the left, right and Mac-left speakers in a plane. Each tick's first three distances then give the mic's two mirror images, and the Mac's right speaker, off that plane, picks between them. Its position comes from the scan itself.
2. **Refit.** All four speakers are then refitted against every tick, alternating with the mic positions. Each Mac speaker gets a constant distance offset too, which soaks up a Mac hold that wasn't on the speaker's acoustic center.
3. **The frame.** x runs along the Mac's speakers. Up can point any way square to that (tilt), leaning up to 9° off square (roll).
4. **The box.** As with two speakers, the solver alternates between the mic's side of the plane at each tick (now mostly settled by the distances) and the best box, then polishes.

Three catches:

- **Which way is up.** A box has three axes, and echoes don't say which is vertical. The best few up directions each get the full box fit, and given `--room`, only the true vertical leaves walls that far apart, so give it. Floor and ceiling also look alike, so the box is turned so the Logitech farthest from the Mac's height is above it.
- **Mirror image.** Distances can't tell a room from its mirror image, so the map may be mirrored left to right.
- **Seeing the effect.** "up or down unsure" says on what share of ticks the distances couldn't pick the side. It was 97% for the flat layout and about 0% for the raised one in simulation.

`python3 simulate.py NAME --mac --raised [--messy]` simulates the right speaker raised; `--lamp [FWD]` simulates the left one on a lamp 1 m above the laptop, the right one on the desk 0.9 m to its right and FWD m in front. With `--room 3.6 3.0` they solve to every wall and the floor and ceiling within about 2 cm, up within 2°, and the mic within about 1.5 cm, in 15–20 s. Floor and ceiling distances are from the left speaker, so up on a lamp the floor is the far one. The flat layout (`--mac` alone) can lock onto a floor-plus-ceiling double bounce as the floor.

### With two speakers

The two direct distances put the mic on a circle around the line through the speakers: how far along it and how far from it are known, but not the angle around it. The room is taken to be a level box at any angle to the speakers: a floor, a ceiling, and four walls a quarter turn apart, turned by one unknown angle. The mic's angle at every tick and the box are solved together:

1. Find the most likely smooth path of angles for a given box. The mic must stay inside it.
2. Find the best box for those angles.
3. Repeat, starting from ten floor and ceiling guesses, with the walls joining after the first rounds.
4. Polish the two best results by nudging one number at a time against the full score.

Three catches:

- **Upside-down fits as well.** A top-for-bottom mirror image of the whole solution fits the echoes just as well, so the echoes can't say which plane is the floor. `room.html` guesses the one nearer 1 m below the tweeters, and "swap floor and ceiling" flips it.
- **A double bounce looks like a wall.** Front wall then back wall looks just like one wall a room-depth behind the speakers. The real single bounce is louder, so echo strength isn't capped low.
- **Walls need nearby passes.** A wall only gets reliable echoes when the mic passes reasonably close to it. Each wall's strength says how much better its distance fits than a typical one, and under 2× is shaky.

On simulated rooms, straight or turned 30° to the speakers, it finds every wall within 2 cm and the mic within about 2.5 cm. The track viewer draws the solved room's predicted echoes over the measured ones ("predicted echoes"), and `room.html` shows the box and the mic's path.

If you know the room's floor size, give it: `python3 solve.py office --room 338.7 328.5` (cm or m, either way round). Opposite walls are then held that far apart, which leaves the box's turn and position to find instead of four separate walls. That helps a lot when junk stacked along the walls and soft things like a hanging quilt muddy their echoes.

**Where it stands (Dec 2026):** the simulations solve well, but in the real cluttered office the two-speaker solve didn't converge. The mic was placed from only two speakers 85 cm apart, and that line spread it 4 m along the speaker line in a 3.4 m room. Hence the Mac speakers as a third source, and the Logitechs moved 1.7 m apart. The first take with them (`walls4`) places the mic well across the room: the Mac's right speaker, which the placement doesn't use, agrees with it to a median 2 cm. But it can't tell above the desk from below. All four speakers sit near one plane at desk height, the mic crosses that plane all the time, and the cluttered room's echoes are too weak to pick the side. The Mac's right speaker is only 6 cm off that plane, so it can't settle it. The fix is a source well off that plane, so the right Logitech goes up high and `solve3.py` now places the mic in 3D from all four speakers. The `lamp` take (left speaker on a floor lamp about 0.9 m above the Mac, the right one on the desk in line with the Mac's speakers) has the cleanest tracks yet, but still no room that holds the mic positions. Three things go wrong:

- **The Mac's right speaker can't be trusted.** From the lamp speaker it read 119.7 cm at the start and 124.4 cm at the end (110 and 120 in `walls4`), while the Mac's left held within 0.3 cm. MacBooks play each channel through several drivers, and the first arrival jumps between them.
- **One shared plane.** Without it, the other three speakers and the right one in line leave the steep plane through the lamp and the desk line, so every tick has two mirror images 2.9 m apart.
- **The direct sound is often blocked.** It is 6+ dB weaker than a later echo on 27–35% of ticks for the Mac's speakers, against 10–14% for the Logitechs. When the mic is below desk height, the laptop and desk likely block it, and the first arrival is a longer path around them.

Even picking, for every tick, the image nearer the Mac puts 2% of positions below the floor and spreads them over 4.9 × 3.6 m.

### Taking a scan for the walls

`python3 record.py walls --scan 180`, then walk the room's edge slowly:

- Keep the mic about half a meter out from each wall, once at chest height and once low.
- Duck into each corner.
- Keep the mic on the speakers' side of your body, so you don't block the direct sound.
- Finish with some passes through the middle, high and low.

## Files

- `aggregate.swift`: makes the 4-channel EchoRoom output device
- `common.py`: the tick (a 10 ms chirp, 1.5 to 14 kHz), the schedule, and the cue beeps
- `record.py`: plays and records in one sounddevice stream (pip install sounddevice scipy)
- `analyze.py`: matched filter, clock fit, echo tracks
- `simulate.py`: image-source box room with drift, latency and noise
- `solve.py`: the walls and the mic's path; hands 4-speaker takes to `solve3.py`
- `room.html`, `room.js`: the solved room in 3D
