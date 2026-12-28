# Ensemble: is this map gerrymandered?

Paint congressional districts on a real precinct map. Your browser then draws thousands of random legal maps with the ReCom Markov chain and shows where yours falls among them. There's no backend and no account; nothing leaves the device.

- **Draw.** A WebGL map of every precinct (2,692 in North Carolina, 9,255 in Pennsylvania). Paint with an adjustable brush, erase, pan, zoom, undo and redo; on a phone, one finger paints and two pan and zoom. Keyboard: focus the map, then arrows pan, `+`/`-` zoom and Space paints under the crosshair. The district table doubles as the palette and updates live with population, deviation from equal size, contiguity, Democratic share and winner. Start from a blank map or an enacted plan (NC 2011, 2016, 2019 and the retired judges' plan; PA 2011, the 2018 remedial plan and five proposals).
- **Random maps.** Choose a population tolerance (±0.5% to ±5%) and how many maps (10,000 to 100,000). One chain runs per processor core, streaming results as it goes, at about 10,000 maps a second on a recent laptop.
- **Verdict.** A plain-language finding, then five exhibits: seats won (filling in live, with your map marked), districts ranked by Democratic share (box plots, which show packing and cracking), the efficiency gap, the mean–median difference, and the seat verdict under every election in the data. Each chart has a table equivalent. Flip through sample random maps on the main map, and copy one to edit.
- **Share and export.** The link holds the whole plan (about 1.5 KB for Pennsylvania); plans also save and open as `.json`, or as `.csv` by precinct ID. Export the map or the exhibits as PNG.

## What the random maps don't model

The Voting Rights Act, county and city splits (your splits are counted, not compared), compactness rules, communities of interest, incumbents, real candidates and turnout, and exact population equality (whole precincts can't reach it, so random maps meet the tolerance you set). ReCom samples a particular spread of maps (spanning-tree weighted). The app says all this in the Random maps tab.

## Data

Precinct shapes, 2010 Census population, election results and enacted plans come from [MGGG-States](https://github.com/mggg-states) under the Open Database License 1.0. `tools/build_state.py` turns each state's shapefile into compact binary files plus a rook adjacency graph. Adding a state is one entry in `tools/states.json`; see [tools/README.md](tools/README.md).

## Files

| | |
|---|---|
| `index.html` | The app: inline CSS and JS, WebGL2 renderer, charts, sharing |
| `recom.js` | ReCom, Wilson's uniform spanning trees, recursive seed plans, contiguity, scoring. No dependencies |
| `worker.js` | Runs one chain and streams scored maps |
| `data/` | Built state data |
| `tools/` | Data build, icon and palette scripts |
| `tests/` | ReCom tests |
| `vendor/` | earcut (ISC), TeX Gyre Schola (GUST licence), Public Sans (OFL) |

## Tests

```bash
cd ensemble && /System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc tests/run-jsc.js
```

Or open `tests/` in a browser. The tests check that every ReCom step keeps each district in one connected piece and within the population tolerance: on grids, on uneven populations, and on the real NC and PA graphs at 1% and 0.5%. They also check that Wilson's algorithm draws spanning trees uniformly, that an impossible tolerance fails cleanly, and the efficiency gap and mean–median on worked examples.
