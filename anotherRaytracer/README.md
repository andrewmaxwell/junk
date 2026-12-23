Another Raytracer - A WebGPU path tracer with fog, rainbow glass, teapots, fractals, and depth of field.

A progressive path tracer in a WebGPU compute shader. Shapes: balls, panels, rounded solids, Utah teapots, diamonds and fractals. Materials: paint, varnish, metal, glass and light.

## Use

- Drag to orbit. Shift-drag or right-drag to pan. Alt-drag to look around in place. Pinch to zoom.
- **Planet** — choose **Globe** to see the whole planet. Drag to spin it and double-click a feature to descend. **Back** or **Z** undoes a camera gesture, including a whole wheel burst. History is local to the scene.
- **Look** turns in place, keeping the grabbed point under your pointer. **Slide** (also right-drag or Shift-drag) tracks sideways at the grabbed depth. **Orbit** (also Option/Alt-drag) holds the grabbed feature still as you circle it.
- Click to focus, Shift-click to center, double-click to approach, and ⌘/Ctrl-click to edit. Option/Alt-click places the sun on that sightline, including behind terrain.
- Shift + Option/Alt-drag from the base of a subject toward its top to make that line vertical. Shift + Option/Alt-click to level the frame. **Photography → camera roll** rotates the image clockwise in degrees, saved as `roll` in the URL.
- Scroll to zoom toward whatever is under the pointer. Each step covers a fraction of the distance, so you can keep closing in on any detail.
- In other scenes, click to select, focus and orbit at that depth.
- Drag a selected ball or teapot to move it. Fractals move only with ctrl or ⌘ held, so clicking them while exploring is safe.
- Keys: ← → change scenes, space pauses, **r** resets the view, **d** toggles the denoiser, **t** cycles tone curves, **n** shows refining tiles, Backspace deletes, Esc deselects.
- The URL holds the scene, view, edits and settings, so it can be shared. `photons=false`, `sampling=light|bsdf`, `detail=0` and `timing` are for comparisons.
- **Quality**: interactive (0.5×, 128 spp), preview (1×, 512 spp, the default) or final (2×, 4096 spp, no noise target or clamp, tent filter). Images are capped at 10 megapixels.
- **Objects** edits the selection: material, finish (wood, marble, brushed metal and others, and for Mandelbulbs, fractal colors, whose bands pattern scale spreads), color, size, glass's frost, index and haze, and a fractal's levels or power. **add object** adds a shape.
- **Lighting → HDR map** adds generated studio, loft or dusk light, or a local `.hdr` panorama.
- **Lighting → sun height and direction**, in scenes with a `sun` (the planet), move the sun as seen from where the camera looks: degrees above the horizon there, and right of the view. The sun stays put as the camera moves on.
- On the planet, **sun diameter** softens shadows as it grows while keeping direct irradiance at the target constant. **Aerosol fraction** (stored as `fogForward`) sets the share of extinction at 550 nm from aerosols. Try 0.16 for cool skylight or 0.3 for a stronger halo. Existing links use the new model.
- **Mineral variation** varies roughness, varnish coverage and color across the planet’s fractal finish. Set it to zero for the original finish. **Translucency** defaults to zero. Try 0.25 on backlit branches. Higher values cost more and soften fine detail.
- **Photography** sets the field of view and depth of field, and adjusts white balance, exposure, contrast, tone and lens effects without restarting the render. Depth of field is the lens radius as a fraction of the focus distance, so it looks the same at any scale.
- **Save** exports an Ultra HDR JPEG, a 16-bit PQ PNG or an SDR PNG.
- Check the denoiser at `tests/denoise.html`.

## Scenes

cornell, veach (Veach's MIS test), shafts (fog through blinds, the default), caustics, teapots, diamond, fractals, fractalography (a quaternion Julia set), lasers (a ball lens, checked against Snell's law), mirrors, bokeh, sunset, rgb, neon, window (stained glass beams in haze), studio (rounded solids under HDR light), planet (a porcelain Mandelbulb in sunlit space, with air that thins with height).

## How it renders

- **Lights**: each bounce sends one shadow ray to a light picked by its brightness and also bounces at random, and MIS weighs the two. Paths end by Russian roulette on throughput.
- **Materials**: GGX with visible-normal sampling and energy compensation. Fresnel coats. Glass picks reflection exactly by Fresnel, with dispersion (one wavelength per path). Panes are thin, and wavy when rough.
- **Caustics**: progressive photon mapping, gathered at the first diffuse surface or point in fog. Lasers are photon emitters only.
- **Fog**: equiangular sampling. Uneven fog uses delta and ratio tracking. A scene's `atmosphere` makes fog thin exponentially with height around an object, bounded at 8 scale heights. Rays that miss everything still cross it, which gives the sky and the glowing rim. Below a scale height or so, it shrinks to fit the camera's height above the ground (`atmosphere()` in camera.js), so close-ups get the same fade with distance as wide views.
- **Planet light** uses a Rayleigh phase function and a Henyey–Greenstein approximation to Mie scattering, with a shared exponential height profile. Each RGB channel weights the sampled direction by its own mixture. Shadow rays use residual ratio tracking. Diffuse bounces mix cosine sampling with a folded sky hemisphere, with both probabilities included in MIS.
- **Subsurface scattering** uses a bounded random walk with up to six free flights, escape tests and a diffuse exit. Its mean free path is 0.055% of the planet radius. Unresolved exits fall back to local shading. This is an artistic approximation for the planet’s diffuse material.
- **Sky**: Nishita's model of sunlight through the atmosphere.
- **Fractal colors**: the Mandelbulb's distance tracks orbit traps, how close each iteration comes to the origin and the axis planes (`bulbTrap`), and `fractalColor` maps them through a cosine palette tinted by the object's color, paler on up-facing flats and darker deep down. It skips `detail`, so it works with surface detail off.
- **Geometry**: teapots and big scenes use a BVH. Diamonds are the inside of 73 facet planes. Fractals are sphere traced.
- **Sampling**: Sobol sequences. Adaptive 8×8 tiles stop once they meet the noise target. Big images are drawn in bands, up to 16 samples per pixel at a time, or one with photons.
- **Denoising**: SVGF with firefly rejection, plus temporal history while moving.
- **Display**: AgX tone mapping, automatic HDR, glow, vignette, grain, chromatic aberration and depth of field.

## Files

- `main.js`: frame loop.
- `renderer.js`: pipelines and buffers.
- `settings.js`: settings and the URL.
- `panel.js`: the GUI.
- `controls.js`, `camera.js`: input and the orbit camera.
- `editor.js`, `world.js`: object editing.
- `scenes.js`: the scenes.
- `shapes.js`: packing objects for the GPU, and picking.
- `teapot.js`, `diamond.js`, `fractal.js`, `hierarchy.js`: geometry.
- `sky.js`, `ggx.js`, `photons.js`: tables and emitters.
- `shaders/`: the WGSL. `trace.js` joins the tracer's pieces into one module, so their names are shared and their order doesn't matter.

## Rules that are easy to break

- Prefer simple code and single estimators. Light tracing for caustics was removed because two estimators had to agree on which paths each one counted.
- The trace shader is compiled for what's in the scene (`sceneFeatures` in `renderer.js`, the `HAS_` overrides in `shaders/geometry.js`). Code for a new kind of object needs its own, or existing scenes pay for it in registers, even if it never runs.
- Pixels run in lockstep groups of 32, each waiting for its slowest. In scenes with a Mandelbulb (`PAUSES`), rays march 16 steps at a time and shadow rays queue, so each pixel moves on alone: ray, bounce, then its next sample (`advancePath`). Keep that one flat loop. A loop inside it, or a `continue`, which compilers turn into one, left 9 in 10 pixels idle. In other scenes this was 10–40% slower, so there paths go straight through.
- Bound every loop. A ray that never finished hung the page, and the GPU seemed to stay busy even after the browser closed.
- Light too dim to see gets a shadow ray only sometimes, and counts for more when it does (`SHADOW_WORTH`), which keeps the average right.
- The trace shader uses all 8 storage buffers, the default limit and all that phones may offer. Pack new data into spare channels or existing buffers.
- `Params` in `shaders/common.js` must match `writeParams` in `renderer.js`, including the size, a multiple of 16 bytes.
- WGSL reserves `filter`, `common`, `smooth` and `flat`, and its `max` takes two arguments.
- Teapots, diamonds and fractals go last in the objects buffer and have their own loop in `advanceRay`. Adding them to the main loop made every scene slower.
- Camera paths and photons split light through `causticState`, `isSmooth` and `glossyShare`. Change one side and the other must match, or check with the white furnace.
- Photons from far lights are snapped back onto spheres and plates because of float error.
- `box` leaves out the bottom of boxes that sit on something. Floating boxes need `floating`, or shadow rays leak in.
- Panes pass shadow rays only when flat. Wavy panes bend light, so photons carry it.
- Fog ends at the farthest surface, so open windows need something outside. An atmosphere is the exception.
- Fog's majorant (`fogSpan`) is the atmosphere's density at the ray's closest point to its center, clipped to its top. Without that, rays to a far sun took hundreds of wasted steps.
- Scene edits in URLs are stored by object index. Add new objects at the end of a scene.
- Mandelbulbs are hit within half a pixel (a quarter on the planet in Final). The minimum tolerance is 1e-6 radii, reduced to 4e-7 on the planet and for CPU picking. For planet scenes, translate objects, lights, atmosphere and temporal history into the eye frame before float32 upload. Mandelbulbs use the spare dimensions record for the local eye position. The orbit itself still uses float32 and eight iterations, so extremely deep zooms have a finite limit.
- On a planet (a scene with an `atmosphere`), up points away from its center below the camera's target, so the horizon stays level. Yaw and pitch in the URL are measured from that up.
- The camera in the URL keeps the target to a ten-thousandth of its distance, and angles to five places, so close-ups reload where they were.
- Fractal hits require a shrinking distance and never come on the first step, so rays leaving a surface don't hit it again. Glass sponges march by the distance's sign and need a threshold well under EPSILON. Close up, Mandelbulbs' distances overstate by up to about half, so their steps take 0.6 of it (`BULB_STRIDE`), in clicks too. Full steps jumped through thin walls, showing the bulb's inside as smooth, shifting blobs. More iterations or a larger escape radius didn't help.
- Avoid `backdrop-filter` over the canvas, which stalls the GPU.
- Temporal history is display-only and fades to zero weight by 16 samples.
- Hierarchies are built only for 40 or more objects. Fewer was slower.
- A diamond turning lavender under dispersion is real light, not a bug: red and blue bend into its dim facets.
- lil-gui swallows key events, so shortcuts don't work right after you click a panel control.

## Measuring

- Use headless Chrome through Playwright (`channel: 'chrome'`, `--enable-unsafe-webgpu`), with a fresh browser for each run.
- **Speed**: with `noise=0`, compare the spp gained between two readings a few seconds apart. Alternate A, B, A, B, since the GPU slows as it warms.
- **Correctness**: render to a fixed `spp` with `noise=0` and no denoising, glow, vignette, grain or aberration, then compare mean brightness. A faster change that shifts the mean is a bug.
- **Materials**: in a white furnace (radius-1000 white light, `tone=clip`, `exposure=-1`, no detail), every object should match the background. Brighter means a material creates energy.
- **Noise** in the planet scenes comes from rare, bright glints, so a few dozen samples miss most of it and make a change look better than it is. Compare 500 or more. Ending deep paths early looked twice as good with 63 samples, and lost with 1,000. (Picking points in the air by its density didn't help either: the dense air is mostly in shadow.)
- Shader errors appear in the stats line. A blank image with no message there is a logic bug.
