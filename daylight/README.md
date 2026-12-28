# Daylight — will this room get sun?

Enter an address, pick a window or a spot, and see how sunlight and the shadows of nearby buildings move across the day and the year. Plain HTML, CSS and JavaScript modules: no build step, no backend, no accounts. Installable as a PWA.

- **Place:** address search (Nominatim, on submit only, at most one request a second, results cached), drop a pin on an OpenStreetMap tile map, or use the device location. Coordinates (`42.37, -71.12`) work in the search field too.
- **Buildings:** footprints and heights from OpenStreetMap through the Overpass API. Missing heights are estimated from `building:levels` (3.2 m a level) or from the building type, shown with dashed outlines and marked "Estimate" in the building list. Correct any height, or add a box for a missing building or tree. Areas, corrections and boxes are kept on the device in IndexedDB.
- **Sun:** solar position from Meeus (the NOAA method) with nutation, parallax and refraction. Times use the place's own IANA time zone (looked up from Open-Meteo, saved in the URL), so daylight saving follows that zone's rules.
- **Scene:** three.js (vendored in `vendor/three/`, r188, MIT) with real shadow mapping, orbit, pan and zoom, a time scrubber and a date control. Sky colour and sunlight warmth follow the sun's altitude. The sun-path arc for the date, the solstice arcs and a compass ring are drawn over the model.
- **The answer:** the spot's direct sun is ray-cast against the extruded footprints every 2 minutes: hours of direct sun, first and last direct light, what blocks it most, and a month-by-hour grid for the 21st of each month. Two spots can be compared side by side.
- **Sharing:** place, spots, date and time live in the URL. "Save view" and "Save grid as PNG" export images with attribution.

Not modelled: terrain, trees and buildings missing from OpenStreetMap unless you add them, clouds, roof shapes, balconies and window reveals, buildings outside the fetched circle, and reflected light.

## Tests

Serve the repository (for example `python3 -m http.server`) and open `daylight/tests.html`. It checks solar position against Meeus example 25.a, the NREL SPA reference case and US Naval Observatory values; sunrise, sunset and solar noon against USNO tables across daylight-saving changes in Cambridge MA, London and Sydney; time-zone day lengths; height parsing; ray casting against known geometry; and analysis of the bundled sample area. The page title reads `PASS n/n` when everything passes.

## Data

`sample/harvard-square.json` is a 170 m area around Plympton Street, Cambridge, Massachusetts, from OpenStreetMap (© OpenStreetMap contributors, ODbL 1.0), used by "Try an example" and by the tests.
