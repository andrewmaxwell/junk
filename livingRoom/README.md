Living room theater planner - 2026 - Finds the best layout for each TV or projector option in one living room and scores every seat

Run `npm run dev` from the repo root and open http://localhost:3000/livingRoom/. The page opens with the measured layout. Use a display card or a fragment such as `#aeth132` to inspect a candidate. The 3D view loads Three.js from a CDN. Scores and setup instructions also work without WebGL.

Edit measurements, equipment, couch and speaker locks in `room.json`. Run `node precompute.js` to regenerate `results.json` and `npm test` (both from this folder) to check the model. Neither command requires package installation. The calibration summary records the source measurement data.

`model.js` builds and scores layouts. The optimizer tests seeded candidates, then evaluates treatment and subwoofer pairs for shortlisted layouts. It prefers fewer hard violations, then higher scores. The search screens candidates on a four-inch grid and evaluates the shortlisted layouts and the measured room on a one-inch grid. The yellow circle marks the narrowest point on a shortest route among the widest sampled routes. Its diameter is the estimated clear width. Set the minimum in inches with `walkwayMinimum` in `room.json`. A failed search means the tested layouts missed the requirement.

The picture score aims for the screen to fill `fovTarget` degrees of the view across (40 by default), with full marks from 3 below to 5 above. A screen too small or too big for the seat loses points.

`planner.js` renders scenario selection, seat scores and setup measurements. `scene.js` draws the room and handles its cameras.
