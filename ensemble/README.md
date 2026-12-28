# Ensemble: is this map gerrymandered?

Open a state and Ensemble shows a real congressional map already judged: how many seats it gives each party, and how that compares with 100,000 maps a computer drew without looking at any votes, only geography and equal population. Then draw your own and see where it lands. There's no backend and no account; nothing leaves the device.

- **Result.** Each state opens on its best-known enacted map (NC's 2016 plan, PA's 2011 plan); a menu switches to the others or to your own. The finding is said in counts of maps, for the party the map favours: "The 2016 enacted plan gives Republicans 10 of 13 seats with 52.0% of the two-party vote. Of 100,000 neutral maps, 3,130 (3.1%) give them 10 or more." It is rated Normal range, Unusual (rarer than 5%) or Far outside the normal range (rarer than 1%). A row of chips repeats the finding under every election in the data, and choosing one switches the election. Exhibit 1 is a dot plot of 100 dots, each one in a hundred neutral maps, with the normal range (middle 90%) shaded. Shuffle through 30 neutral maps on the main map. A short card says what the result can't tell you. Packing and cracking, the wasted-vote gap (efficiency gap), the median-district tilt (mean–median) and the every-election chart sit under "More measures". Each chart has a table equivalent.
- **Try drawing.** A WebGL map of every precinct (2,692 in North Carolina, 9,255 in Pennsylvania). Start blank, from a neutral map or from an enacted plan. Paint with an adjustable brush, erase, pan, zoom, undo and redo; on a phone, one finger paints and two pan and zoom. Keyboard: focus the map, then arrows pan, `+`/`-` zoom and Space paints under the crosshair. The district table doubles as the palette and updates live with population, deviation from equal size, contiguity, Democratic share and winner. When every precinct is in a district, "See the result for your map" judges it instantly against the same 100,000 maps.
- **Check our work.** Draw your own neutral maps in the browser: choose how equal districts must be (±0.5% to ±5%) and how many maps (10,000 to 100,000). One chain runs per processor core, at about 10,000 maps a second on a recent laptop, and the result switches to them. At the same tolerance the panel compares their seat range with the maps drawn in advance. The full list of limits and the method are here too.
- **Share and export.** A link opens an enacted map's result (`#nc/PRES16/@newplan`) or carries your whole plan (about 1.5 KB for Pennsylvania); plans also save and open as `.json`, or as `.csv` by precinct ID. Export the map or the exhibits as PNG.

## Neutral maps drawn in advance

`tools/prebake.js` runs the same `recom.js` chain the workers run: 8 chains from their own random starts, 2,000 warm-up steps each, then 12,500 recorded steps each, every district within ±1%, with fixed seeds so a rebuild gives the same file. Every map is scored under every election. `data/<state>/baseline.json` keeps exact seat counts, 1,001 quantiles of the efficiency gap and mean–median, 101 percentiles of each ranked district's share, and 30 sample maps (NC 203 KB, 86 KB gzipped; PA 354 KB, 151 KB gzipped). NC takes about 45 seconds and PA about 75:

```bash
cd ensemble
JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc
$JSC tools/prebake.js -- nc > data/nc/baseline.json
```

## What the neutral maps don't model

The Voting Rights Act, county and city splits (your splits are counted, not compared), compactness rules, communities of interest, incumbents, real candidates and turnout, and exact population equality (whole precincts can't reach it, so neutral maps meet a tolerance instead). ReCom samples a particular spread of maps (spanning-tree weighted). A rare result says maps drawn without votes seldom do this well for one party; it is not the probability that a map was drawn on purpose. The Result says the short version; Check our work lists it all.

## Data

Precinct shapes, 2010 Census population, election results and enacted plans come from [MGGG-States](https://github.com/mggg-states) under the Open Database License 1.0. `tools/build_state.py` turns each state's shapefile into compact binary files plus a rook adjacency graph. Adding a state is one entry in `tools/states.json`; see [tools/README.md](tools/README.md).

## Files

| | |
|---|---|
| `index.html` | The app: inline CSS and JS, WebGL2 renderer, charts, sharing |
| `recom.js` | ReCom, Wilson's uniform spanning trees, recursive seed plans, contiguity, scoring. No dependencies |
| `worker.js` | Runs one chain and streams scored maps |
| `data/<state>/baseline.json` | The neutral maps drawn in advance, summarised |
| `data/` | Built state data |
| `tools/` | Data build, neutral-map prebake, icon and palette scripts |
| `tests/` | ReCom tests |
| `vendor/` | earcut (ISC), TeX Gyre Schola (GUST licence), Public Sans (OFL) |

## Tests

```bash
cd ensemble && /System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc tests/run-jsc.js
```

Or open `tests/` in a browser. The tests check that every ReCom step keeps each district in one connected piece and within the population tolerance: on grids, on uneven populations, and on the real NC and PA graphs at 1% and 0.5%. They also check that Wilson's algorithm draws spanning trees uniformly, that an impossible tolerance fails cleanly, and the efficiency gap and mean–median on worked examples. For each state's `baseline.json` they check that seat counts add up, that quantiles rise (and each district rank sits at or above the one below), and that every stored sample map is complete, contiguous and within tolerance.
