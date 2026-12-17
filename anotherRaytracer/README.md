Another Raytracer - A WebGPU path tracer with fog, rainbow glass, teapots, fractals, and depth of field.

A progressive path tracer in a WebGPU compute shader: balls, flat panels, Utah teapots, brilliant cut diamonds, Menger sponges and Mandelbulbs, in paint, varnished paint, metal, glass and light.

Drag to orbit, shift-drag or right-drag to pan, scroll to zoom; on a phone, pinch to zoom and drag two fingers to pan. Click or tap anything to select it and focus on it. Each scene opens with a line saying what it is, with arrows to the next; ← and → do the same. The URL keeps the scene, the view, any edits and any changed settings, so the address bar is a shareable link. Keys: space pauses, **r** resets the view, **d** toggles the denoiser, **t** cycles tone curves, **n** shows refining tiles, Esc deselects.

## Quality and photography

Choose **quality** above the pause button. The URL remembers the mode and any manual sampling overrides. Changing scenes keeps the quality mode and restores the new scene’s defaults.

| Mode | Scale | Max samples per pixel | Noise target | Indirect clamp | Photons per sweep |
| --- | ---: | ---: | ---: | ---: | ---: |
| Interactive | 0.5× | 128 | 0.04 | 20 | 32,768 |
| Preview (default) | 1× | 512 | 0.015 | 50 | 131,072 |
| Final | 2× | 4,096 | off | off | 262,144 |

Dragging or zooming temporarily uses a half-resolution preview. After 280 ms of stillness, the selected resolution returns. The actual size appears at the lower left and is capped at 10 megapixels or the device limit, whichever is smaller. Large images render in bands of 8-pixel tiles sharing one photon map per sweep. Pause and image capture wait for a complete sweep.

Final uses a tent reconstruction filter for subpixel highlights and mixes 45% denoised light with 55% raw light. It can look noisy early on. Press **D** to see the samples alone. Try **Photography → apply look** for six starting points. White balance, tint, saturation, contrast, exposure and tone mapping operate on accumulated linear radiance and can be changed without starting over. A brighter view can reactivate adaptive tiles. Glow scales with image height. HDR uses a soft shoulder approaching the selected headroom.

### Procedural materials

Select an object and choose **finish** in **Objects**. The finish sets the material family, gloss and roughness while keeping your color. Adjust **pattern scale** to make features larger or smaller. Use the `detail` URL parameter to control relief and variation globally. Zero disables procedural detail. Choose **plain** to remove the pattern while retaining the current coating.

Wood uses warped growth rings and directional pores. Marble uses folded mineral seams. Concrete, plaster, leather, linen, velvet and porcelain vary relief, reflectance or roughness. Brushed metal uses anisotropic GGX. Choose glass on a solid object to make the scratched finish available. Fabric sheen and scratches are approximations, and relief uses shading normals without changing silhouettes.

### Rounded solids and HDR lighting

Open **studio** to see gold, ceramic, brushed metal and glass lit entirely by a floating-point environment. Under **Objects**, add a box, cylinder, capsule or torus. Tilt and size keep the bottom at its current height. The bevel on boxes and cylinders is a percentage of the smallest half dimension. These are solid surfaces, including the inside of glass.

**Lighting → HDR map** works in every scene. Studio, loft and dusk are generated light rigs. Rotation turns the lighting and reflections together. A stop of intensity doubles the light from the map. The maps have unit average luminance at 0 EV. The original lights stay in place, except that a map replaces the procedural sky in Sunset. Turning off the only light in Studio leaves it dark.

**Open local .hdr** reads a latitude-longitude Radiance RGBE panorama in this tab. Use standard -Y +X scan order, flat or scanline RLE, up to 16,384 × 8,192 and 256 MiB. Large maps are reduced to at most 2,048 × 1,024 in a worker. Local files stay on this device and must be reopened after reload. Built-in map choices are shareable by URL.

The status line reports HDR or SDR output. The renderer automatically follows the display and requests extended WebGPU output whenever available. HDR lighting works on either display type. The arrow beside **Save** chooses the file format. **Save HDR JPG** exports an Ultra HDR JPEG with an SDR base and a full-resolution gain map. HDR viewers can restore highlights up to the available display headroom. Keep the original JPG since recompression can strip the gain map. **Save HDR PNG** keeps the HDR preview curve and headroom in a 16-bit Rec. 2020 PQ PNG with 203-nit reference white. Use an HDR-aware viewer. **Save SDR PNG** applies the SDR tone curve for wider compatibility. All exports omit the selection outline and tile overlay.

## Fractalography

Open **fractalography** for a single gold quaternion Julia set under studio lighting. Click it to focus and change **fractal** to compare subjects at the same framing. Choose **Objects → add object** in any scene for a second subject. All six shapes are individually selectable.

Try the Sphereflake for reflections between tangent spheres, the Sierpinski tetrahedron for open triangular lace, or the octahedral snowflake for dense crystal facets. The Menger sponge and Mandelbulb remain available. **Levels** changes recursion depth, while the Mandelbulb has **power**. The Julia set and Mandelbulb have approximate interiors, so switching from glass to either uses metal.

## Scenes

- **studio** shows the new solids under a warm key and cool edge lights.

- **cornell**: a Cornell-box hallway lit by a ceiling panel, with mirror, glass, amber glass, gold and glossy balls
- **veach**: the multiple importance sampling test scene from Eric Veach's thesis
- **shafts** (the default): a foggy room lit through window blinds
- **caustics**: glass balls focusing light into their shadows
- **teapots**: a glass teapot the color of tea, glazed china and gold, lit like a product photo: a softbox, a dim fill, and strip lights behind that outline the glass
- **fractals**: a glass Menger sponge casting a lattice of caustics, a gold Mandelbulb, and a white sponge lit down its tunnels
- **lasers**: a ball lens: seven parallel green laser beams through a slightly cloudy glass ball in a hazy room, crossing behind it, the outer ones closer (spherical aberration). Each beam lies on the path Snell's law gives, which was worked out separately and projected onto a render to check: beams 8.5 off the axis cross 11.5 past the ball's center, 3 off cross 14.6
- **diamond**: a big round brilliant in a jeweler's light tent: a ring of softboxes that light whole facets, 40 small lights for sparkle and fire, and one small bright light behind it whose light the stone scatters into its shadow. Little gets through: a brilliant sends most light back out the top
- **mirrors**: two facing mirrors reflecting glowing orbs into the distance
- **bokeh**: balls on a walnut table, with fairy lights blurred into discs
- **sunset**: a low sun, a physically based sky, and hazy air glowing around the sun
- **neon**: a dark gallery lit by colored tubes, after Dan Flavin
- **rgb**: red, green and blue lights casting cyan, magenta and yellow shadows
- **window**: a dusty attic lit only by late sun through a round stained glass window set deep in the wall, ruby, amber, green and cobalt in four quarters, which casts four colored beams through the haze onto the floorboards, rippled by the old wavy glass, in a whitewashed room lit only by that light and what it bounces

**Editing**: the Objects folder changes whatever is selected (outlined in gold): its material, color, gloss, roughness, brightness, size, a teapot's, diamond's or fractal's turn, a sponge's levels of holes or a Mandelbulb's power, and glass's frost, index of refraction and haze. Drag a selected ball or teapot to move it. **add object** drops a shape on the floor in view, clear of what's there; Backspace deletes; **undo all edits** restores the scene. Walls and floors can be lights too: make Cornell's ceiling one for the classic soft-shadowed box.

How it renders:

- **Light**: each bounce aims a shadow ray at one light, picked by how bright it looks from there, within the cone a ball covers or the solid angle a panel covers (Ureña's spherical rectangles), and also bounces at random. Multiple importance sampling weighs the two. Paths end at random once they carry little light.
- **Materials**: rough reflections are GGX microfacets, sampled by visible normals, with the light lost between facets added back (Turquin). Reflections follow Fresnel: varnish reflects 4% head on and nearly all at grazing angles, metal whitens toward grazing, and glass uses the exact formula. Colored glass absorbs with distance. Glass panels are thin panes, like a window's: light goes straight through, tinted by their color, and the two faces reflect 2R / (1 + R) of it between them. Since panes don't bend light, shadow rays see through them too, so light through a window is found directly, not left to photons, and stays sharp in fog. Panes with roughness are wavy instead, like old glass: ripples in their thickness bend light passing through, as thin prisms do, focusing it into rippling caustics on the floor and streaks in the haze, which photons carry. Panels can have a round hole in the middle, for a round window in a wall. In a white furnace, white panes in front of white balls vanish. Frosted glass reflects and refracts off GGX facets, picked the same way; light a facet sends the wrong way is flipped across rather than lost, so in a white furnace it matches the background too. In a white furnace, white balls and teapots of each material match the background within 1% at their centers; varnish loses up to 8% at grazing edges.
- **Caustics**: light that reaches a surface through glass or off a smooth mirror is hard to find from the camera: a path would have to bounce off the surface, through the glass, and happen to hit a small light. In Preview, 131,072 photons per sweep follow it the other way, from the lights toward glass and mirrors (aimed at points spread evenly over panels, like a window's panes, and into the cone around anything else), and land where it does, and the first surface the camera sees gathers the ones nearby (progressive photon mapping, Knaus and Zwicker's). The gathering radius shrinks every frame, so caustics start a little soft and sharpen. The camera's paths leave exactly that light to the photons, so it isn't counted twice: what the surface's paint scatters, and what rough coats and metal reflect (roughness 0.1 and up), while sharper ones, which would need far more photons, keep finding it themselves. Photons that scatter in fog or hazy glass after glass or a mirror are stored there too, for points along the camera's rays to gather (volumetric photon mapping), so light focused through glass glows in fog. Glass balls next to white ones vanish in a white furnace as before. Paths gather photons at the first surface or point in fog they scatter off, and scenes can ask for more: the window scene's room is lit by light bounced off its caustics, and through its haze, so its paths gather at up to 16. The URL parameter `photons=false` turns them off, leaving it all to the camera's paths, for comparison.
- **Dispersion**: the first refraction picks one wavelength, which bends by its own amount, so glass casts rainbow-edged caustics. Denser glass spreads colors more: a diamond's index (2.42) gives it about three times ordinary glass's fire.
- **Fog** fills the scene out to its surfaces. It can scatter forward like haze, and blue more than red like air. Equiangular sampling finds the glow around lights. Fog can be uneven, in wisps and nearly clear gaps (the shafts scene's dust): rays step through it as if it were everywhere as thick as its thickest (delta tracking), scattering where the fog there would, and shadow rays keep each step's share of light that the fog there lets through (ratio tracking). Hazy glass has its own haze inside, which scatters without absorbing (the glass's color does that); glass has no fog in it.
- **Teapots** are Martin Newell's 1975 Bézier patches, cut into 9,120 triangles at load, in a bounding volume hierarchy split by the surface area heuristic, and shaded with the patches' own normals. Like the original, they have no thickness, so glass teapots are solid glass.
- **Finding hits**: a ray tests each ball and plate in turn. Scenes with 40 or more (the window's floorboards, the diamond's ring of lights) put them in a hierarchy of boxes as well, built the same way as the teapot's, so a ray in the window scene tests about 18 boxes and 5 objects instead of 101.
- **Diamonds** are round brilliants in Tolkowsky's ideal proportions: 57 facets and a 16-sided girdle. The stone is convex, so it's the space inside all 73 facets' planes, and a ray hits it where it has crossed into the last of them. Diamond bends light by 2.42, so most light entering the crown reflects inside and comes back out, and each wavelength takes a different way.
- **Fractals** have no surface to solve for, only an estimate of how far a point is from them, at most: a ray steps forward by that much until it's within 0.00025 of the surface (sphere tracing). Menger sponges use Inigo Quilez's distance, but measured to each level's own tunnel walls, which makes it right inside too, so rays can march through glass sponges. The original also measured to the middle of each cell, which only matters inside, where glass found walls that weren't there and light got trapped bouncing among them: in a white furnace, a level-2 glass sponge was 1.6% dark and a level-3 one up to 20% where the camera looked through many walls; level 2 is now within 0.1%. Mandelbulbs (power 8 by default, y up) use the usual estimate from the derivative of z → z^power + c, which is only rough inside, so they can't be glass, and creeps up on the surface, so they stop at a thousandth of their radius: 4x faster than at 1/50,000, with detail still finer than a pixel unless you zoom far in. Normals are the distance's gradient. In a white furnace, white sponges and Mandelbulbs in paint, metal and glass are within 1% of the background.
- **Lasers** are too narrow for a path from the camera to ever land in, so all their light comes from photons: from a small disk, straight ahead, through glass (bending each color by its own amount, in the laser's own wavelength) and off mirrors, stored wherever they scatter in fog, in hazy glass, or off a surface, and bouncing on from there, so the spots where they land light the room. Beams show in the haze, inside cloudy glass and in mirrors. They start a little soft, as the photons' radius does, and the room's light from the spots is grainy for a while.
- **Sky**: Nishita's model of sunlight scattered by air, haze and ozone, computed once per scene into a table.
- **Surface detail**: noise bumps paint and smudges glass and mirrors, so nothing is perfectly even.
- **Sampling**: the first choices of each sample follow a scrambled Sobol sequence. Each 8×8 tile gets at least 32 samples, then stops once its noise, as displayed, is below the **noise target**. With photons, all of a frame's samples gather from the same ones, so tiles also judge their noise by how much the photons' light changes from frame to frame, wait at least 32 frames, and assume at least one photon's worth of light could still be missing, so dim corners that rarely get any don't stop black.
- **Denoising**: an edge-avoiding wavelet filter guided by variance (SVGF). Each pixel's noise is known from its samples, so as it fades the filter stops averaging. At 64 samples the denoised image is closer to a 4096-sample render than the raw image at 512.
- **Moving**: moving the camera or an object starts the samples over every frame, so on its own the image would be one sample deep. Instead, the last frame's image is moved to where its surfaces are now, dropped where they don't match (something was uncovered), and averaged in as worth up to 8 samples, as SVGF's temporal part does. A sample far from it counts as noise, so stray bright ones are smoothed away instead of streaking. Once still, it fades out over the first 16 new samples, leaving the samples' own image. While orbiting, the error against a converged render drops by 15-45% (window 21 → 12, teapots 12 → 7, neon 16 → 13, Cornell 11 → 10), and half a second after stopping it's the same or lower. It's part of the denoiser, so **d** shows the raw samples without it. Reflections and things seen through glass lag a little behind while moving, since history follows the surface, not what it reflects.
- **Display**: AgX filmic tone mapping by default (or easing into white, or clipping), automatic HDR on compatible displays, lens glow from the full linear image, cos⁴ vignetting, a contrast curve, optional color fringes toward the corners (chromatic aberration), film grain, and depth of field focused where you click. Phones held upright show more of the scene vertically.

The quality presets handle sampling. For comparison, URL parameters include `sampling=light`, `sampling=bsdf`, and `timing` for detailed statistics.

Files:

- `main.js` starts things and runs the frame loop; `renderer.js` has the WebGPU pipelines and buffers
- `settings.js` the settings and URL; `panel.js` the lil-gui panel; `controls.js` mouse, touch and keys; `camera.js` the orbit camera; `editor.js` editing objects; `world.js` the scene as edited
- `scenes.js` the scenes, and their captions; `hierarchy.js` boxes in boxes, for the teapot and the scene's objects; `shapes.js` balls, panels, teapots, diamonds and fractals for the GPU and for picking; `teapot.js` the teapot's triangles and hierarchy; `diamond.js` the diamond's facets; `fractal.js` fractals' distances, for picking; `sky.js` the sky; `ggx.js` rough reflections' lost light; `vec.js` vector math
- `photons.js` where photons come from: which lights aim at which glass and mirrors, and lasers; `shaders/photons.js` traces them
- `shaders/` the WGSL: `trace.js` joins the path tracer's pieces (`random`, `geometry` with `fractals`, `lights`, `fog`, `materials`, `detail`); `tiles.js` adaptive sampling; `denoise.js` the denoiser, and history while moving; `glow.js`; `display.js`; `common.js` and `tone.js`, which every shader shares

Without WebGPU, the page shows a picture of the shafts scene and says which browsers run it.
