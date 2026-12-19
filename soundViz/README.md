# SoundViz

Use the sound menu to **Record** (R), **Upload** (O), or select an example.
Files dropped into the window also work. The latest personal clip stays
in the menu while you try presets, until you replace it or reload the page.
Audio is decoded locally. Try [three synthetic A4s](?file=timbre&view=cinema),
[glass bells](?file=bells&view=cinema), [sub kick](?file=kick&view=cinema)
or [laser cascade](?file=laser&view=cinema).

Space plays the visible region. Scroll to zoom, drag to pan and use Escape
to back out. Press **1** for Filaments or **2** for Cinema. Both use the
same time and log-frequency bounds from 20 Hz to Nyquist. Switching views
preserves the current zoom, position and playback.

## Reading Filaments

Filaments reassigns spectral energy in time and frequency. Color responds
to sweep direction and coherence. Brightness is relative to each band's
background and includes zoom compensation. An extra 8192-sample window
at 48 kHz covers the bass, usually through 160 Hz. Scale weights taper
near their limits to suppress low-frequency interference from short windows.

## Reading Cinema

Open [Cinema](http://localhost:3000/soundViz/?view=cinema) and inspect the
bright bass line around 2.8 seconds. Look for peaks near 46, 92 and 139 Hz.
Zoom in to hear the low band. Press Escape to return to the full clip.

At 48 kHz, the windows halve from 341.3 ms at the bottom to 5.3 ms at the
top. They blend over half an octave around 90, 180, 360, 900, 2400 and
6400 Hz. Bass detail costs timing precision. Short treble windows show
fast attacks but merge close pitches. Zoom preserves these window choices.

Above 1.5× zoom the initial display is a preview. After gestures settle,
Cinema blends in the Filaments analysis at the same coordinates. **Fine**
appears when this pass lands. The blend reaches full strength at 6×.
The local spectrum limits the brightness of reassigned detail. Faint
structures can still come from interference between nearby components.


Teal emphasizes prominent peaks that persist in nearby frames. Amber
indicates a rapid local rise. Blue includes leakage and unresolved tones
as well as noise. These cues can overlap.
Cinema combines light from each scale with one exposure per recording,
soft bloom and highlight compression. HDR appears in the key when the
extended WebGPU surface is active. S saves an SDR PNG at canvas resolution.

Click for an independent full spectrum using the dominant window at that
frequency. The blend weight describes that window's contribution to the
display. The graph, peaks and centroid all use that one window. The dBFS
reading excludes lighting effects and the display's within-column peak
selection. The blend weight refers to the underlying spectrum only.

## Inspecting a spectrum

Click either view. The title gives the cursor frequency. Gold ticks show
multiples of that frequency through 16×. They are a ruler, not detected harmonics.
The graph shows a fresh spectrum centered at the selected time, with a gold
cursor. The power centroid is a weighted mean frequency. The list shows up to
six local peaks within 30 dB of the strongest, above −90 dBFS. The strongest
peak can be an overtone. The A4 vowel is an example. Listen for the fading
upper notes of the piano and watch the bowed model's vibrato.

In Filaments, the inspector uses a 2048-sample Hann window above 60 Hz
and the longer Cinema measurement below that. Zero padding and peak
interpolation refine estimates of isolated tones. They cannot resolve
arbitrarily close tones. S saves the active plot as a PNG.

## Accuracy checks

Run `node --test *.test.mjs` in this directory. For a visual check try
[noise](?file=signals/noise.wav), [close tones](?file=signals/close.wav) and
[clicks](?file=signals/clicks.wav). Switch between 1 and 2 without moving.
Noise can grow filaments, competing tones can produce bridges, and the Hann
window spreads a click in time. Neither view is a definitive decomposition.

In the 500 + 625 Hz test, the share of reassigned power between 525 and 600 Hz
was 79.19%, 2.32% and 0.011% for 256, 1024 and 2048 samples respectively.
These are separate windows before weighting. Even weights summing exactly to
one don't guarantee energy conservation when estimates differ by scale and
weights vary by location. Treat the rendered brightness as a visual aid.
