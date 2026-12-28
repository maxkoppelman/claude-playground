# Ensemble tools

Everything here uses only the Python standard library. Run from `ensemble/`.

## Add a state

1. Find the state's repository under [github.com/mggg-states](https://github.com/mggg-states). You need a zipped shapefile of precincts (VTDs, wards) with total population, two-party votes for at least one statewide race, and ideally the enacted congressional plans as columns. Read its README for the column names, then list the shapefile's columns:

   ```bash
   python3 -c "import zipfile,io,struct,sys;z=zipfile.ZipFile(sys.argv[1]);d=[n for n in z.namelist() if n.endswith('.dbf')][0];b=z.read(d);print([b[o:o+11].split(b'\0')[0].decode() for o in range(32,b.index(b'\r'),32)])" path/to/STATE.zip
   ```

2. Add an entry to `states.json`, copying `nc` or `pa`: the zip URL, the shapefile's base name, which columns hold the precinct ID, name, county and population, the number of congressional seats, each election's Democratic and Republican columns, and the plan columns. Give an election a `check` of official statewide `[Democratic, Republican]` totals and the build stops if the columns don't match within 2%, which catches swapped parties. Fill in `about` from the repository's README; it is shown in the app's "About the data" panel.

3. Build:

   ```bash
   python3 tools/build_state.py xx
   ```

   It downloads the zip (or pass `--zip path`), writes `data/xx/` and adds the state to `data/states.json`, which feeds the app's state menu. Building North Carolina or Pennsylvania takes about five seconds.

4. Draw its neutral maps in advance, so the state opens on an instant result. Set `featured` in its `states.json` entry to the plan it should open on (otherwise the first plan), then:

   ```bash
   /System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc tools/prebake.js -- xx > data/xx/baseline.json
   ```

   Rerun it whenever the state's data is rebuilt. Without `baseline.json` the app still works; the Result asks for a live run instead.

5. Add `./data/xx/meta.json`, `geometry.bin`, `graph.bin` and `baseline.json` to the precache list in `sw.js` only if the state should work offline before it is first opened, and bump `CACHE` (also after rerunning the prebake).

6. Run the tests. They pick up only `nc` and `pa` by name; add the new key to the list near the end of `tests/recom.test.js`.

The adjacency graph is "rook": precincts are neighbours when they share a stretch of boundary. Islands and other pieces that touch nothing are joined to the nearest precinct, and the joins are listed under `bridges` in `meta.json` and mentioned in the About panel. Shapefiles in latitude and longitude get a simple equirectangular projection; projected ones are used as they are.

Plans with a district count different from `seats` are skipped with a message. MGGG assigns enacted plans to precincts by majority area, so some come out slightly unequal or in pieces at precinct level. That's real, and the app's contiguity warnings show it.

## Files the build writes

| File | Contents |
|---|---|
| `meta.json` | Counts, elections with statewide totals, plans, data source and licence, and the offset, type and length of every section in the two binary files |
| `geometry.bin` | Precinct outlines: `ringPrecinct` (u32), `ringStart` (u32), `ringHole` (u8), `points` (u16 x,y pairs on a 0–65535 grid, north up) |
| `graph.bin` | Per precinct: `pop` (u32), `county` (u16), `centroid` (f32 x,y); the graph as `adjStart`/`adj` (u32, compressed rows); `D_<key>`/`R_<key>` votes (f32) per election; `plan_<key>` (u8, districts 1..seats) per plan |
| `names.json` | Precinct IDs and names, loaded only for the hover card and plan files |

Outlines are simplified with Douglas–Peucker along shared arcs: every place where the set of neighbouring precincts changes is pinned, so both sides of a shared boundary simplify identically and the map has no slivers or gaps. Adjacency is computed before simplifying.

## Icons and palette

- `make_icons.py` draws `icons/*.png`: a seat histogram with one bar marked in exhibit yellow.
- `palette.py` searches for the 18 district colours in `index.html`. It maximises the smallest colour difference between any two, under normal vision and simulated protanopia, deuteranopia and tritanopia. The current palette keeps every pair at least ΔE 11 apart under all four (the Tol palettes it replaced fell to ΔE 2.4 for some pairs), and consecutive district numbers at least ΔE 14 apart.
