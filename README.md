# claude-playground

## Note — Vestaboard control panel (`vestaboard/`)

A phone-friendly web app for a Vestaboard Note (3 × 15 split-flap board): type or paint on the board, templates, countdowns, habit and counter trackers, stocks (Finnhub), weather (Open-Meteo), a focus timer, games, live rotation, timed messages and history.

- Open the GitHub Pages address on your phone, then **Share → Add to Home Screen** to install it.
- On first launch, paste your Vestaboard Read/Write API key. It's stored only on that device; **no key lives in this repo**.
- Data (templates, habits, countdowns…) is per device. Use Settings → Backup to move it between devices.

### Flap — a virtual split-flap board

No Vestaboard? On first launch, choose **Use a virtual board** next to the key prompt. Everything that would go to a real board (compose, paint, templates, countdowns, trackers, rotation, timed messages, games) flips on a board on screen instead, and nothing is sent to rw.vestaboard.com. If you have a key, nothing changes unless you turn on **Settings → Mirror my Note**, which shows a live copy of your board in Flap.

- **Flap** section: the board, Replay, and an optional flap sound (off by default).
- **Display**: `vestaboard/?display` shows only the board, full screen, with the screen kept awake and the cursor hidden. It follows what you send from the same browser. `?display&text=HELLO` shows a message (use `%0A` for a new row) and `?display&b=…` an exact layout, so a board can be shared as a link. Add `&finish=white` for the white Note. Keys: `F` full screen, `S` sound.
- **Export**: save the board as a PNG, or record the flip as a video (MP4 or WebM, wherever the browser can record).
- Reduced motion is respected: tiles change without flipping.

The renderer is self-contained in `vestaboard/flap/flap.js` (canvas 2D, no dependencies) and can be reused: `new Flap(canvas).set(Flap.text('HELLO'))`.

## Cue — teleprompter (`teleprompter/`)

A teleprompter for iPhone and Mac that follows your voice, or scrolls at the words-per-minute pace you set.

- **Follow voice:** speech recognition listens as you read and the reading line glides to the next word you're about to say. Ad-libs make it wait rather than jump; big jumps must be heard twice before it moves. Turn it off any time and it switches to Pace.
- **Set pace:** exact words per minute (60–260). `[pause]` holds for 1.5 s (`[pause 3]` for 3 s). "Wait while I'm silent" holds the scroll until it hears you talk.
- **Camera and video:** show the front camera (or any camera, including an iPhone via Continuity Camera on a Mac) behind the text and record clean takes. The text is never in the recording. Or play a video file behind the text for voice-overs.
- **Takes that survive a crash:** every second of a recording is saved to the device as it's captured. If the app crashes or the phone closes Safari mid-take, the take is recovered next time you open Cue. Takes stay in the Takes list until you delete them.
- **Practice mode:** read the script aloud and get a score out of 100 for how closely you followed it, with skipped, changed and added words marked on the script, ums and uhs, pace, per-section scores and your score history.
- **Pronunciation guide:** type how to say a hard word in braces (`Nguyen{win}`), or save it once in the guide to show it in every script. Hints appear above the word, the guide can say words aloud, and it suggests words in your script that may be hard to say. Voice tracking and practice scoring listen for the respelling too.
- **Air time:** set when you go live and Cue counts down to it in the library, editor and prompter, with a big countdown for the last 10 seconds. It can start scrolling on its own at air time, then counts the time you've been on air.
- **Target length:** set the length you're aiming for (like 2:30). Cue tells you whether the script fits, can set the pace to fit it, and shows whether you're running long or short while you read.
- **Phone in front of the screen:** mark where the phone sits and the text flows around it, above it or beside it.
- **Eye line:** reading line position, narrow columns, and one-tap setups for phone selfie, laptop webcam, phone in front and prompter glass (mirrored).
- **Float:** the prompter in an always-on-top window over Zoom, Meet or Photo Booth (Chrome on a Mac uses Document Picture-in-Picture; Safari uses video picture-in-picture).
- **Control:** keyboard, presentation clickers, foot pedals, gamepads, or a second phone as a remote (pair with a QR code).
- **Share links:** ⋯ → Share link… makes a link (and a QR code for shorter scripts) that opens the script in anyone's Cue, ready to add. The script is packed into the link itself after the `#`, so it isn't uploaded anywhere; anyone holding the link can read it.
- **Appearance:** the sun/moon button in the library switches the workspace between matching your device, Light and Dark. The prompter keeps its own text colours.
- **Scripts** stay on the device. Import `.docx`, `.md` or `.txt`; back up to JSON.

Write `# Section` lines, `[stage directions]` that are never read aloud, `*stressed words*`, `↑` and `↓` where your voice rises or falls (or `[up]` / `[down]`), and `/` for a breath (`//` holds a little longer in Pace). The editor toolbar inserts all of these.
Voice tracking uses the browser's speech service (Apple's in Safari, Google's in Chrome), so it needs a connection. On iPhone it works best in a Safari tab.

### Cadence — a score of your delivery (`teleprompter/cadence/`)

Turn it on in the prompter's Settings → Cadence. After a take, Cue draws what you did as a score along the script, the way music is engraved:

- **The score:** your pitch as a ribbon on a staff above the words (its thickness is how loud you were), rests where you paused with their length, a pace band in words per minute under each line, and fillers marked. Tap or drag anywhere to hear that moment; zoom in and it stays sharp.
- **Against the script:** your `*stress*`, `↑`, `↓`, `/` and `//` marks are drawn on the score: solid where you delivered them, dotted where you didn't, with the reason in the summary.
- **Summary in plain sentences:** average pace and range, fastest and slowest sentences, the longest pause and the longest run without one, level-pitch stretches, fillers per minute, and how the take ran against your target length. No scores out of 100.
- **Compare:** overlay another take of the same script, or load any audio file as a reference and see it in the same notation.
- **Live strip:** an optional thin pitch and pace line at the top of the prompter. It's off by default and never in a recording.
- **Export:** the score as a PNG, the measurements as CSV (one row per word, or one per 20 ms frame).

Everything is measured on the device: pitch (McLeod method) and loudness in an AudioWorklet, nothing uploaded. Cadence keeps a 16 kHz copy of the take's audio for playback on the device. Backups include the measurements, not the audio. Word timings come from voice following; in Pace mode Cadence lines the words up with your speech approximately and says so. If you never turn Cadence on, Cue doesn't load any of it.

`teleprompter/cadence/test.html` checks the pitch, pause and pace measurements against generated audio with known values.

## Ensemble — is this map gerrymandered? (`ensemble/`)

Open a state and see its real congressional map already judged against 100,000 maps drawn without looking at any votes, then draw your own. No backend, no account.

- **Result:** each state opens on its best-known enacted map (NC 2016, PA 2011), and a menu switches to the others or to yours. The finding is in counts of maps for the party the map favours, rated Normal range, Unusual or Far outside the normal range, with chips for every election in the data, a 100-dot plot of seats, a shuffle through neutral maps and a short "what this can't tell you" card. Packing and cracking, the efficiency gap and mean–median sit under "More measures"; every chart has a table version.
- **Try drawing:** a WebGL map of every precinct in North Carolina (2,692) or Pennsylvania (9,255), with an adjustable brush, pan, zoom, undo and redo. A live table shows each district's population, its deviation from ideal, contiguity warnings and the seats it would win. Start blank, from a neutral map or from an enacted plan; a finished map is judged instantly.
- **Check our work:** the ReCom Markov chain runs in Web Workers (merge two neighbouring districts, draw a random spanning tree, cut it where the populations balance). Choose the population tolerance (0.5–5%) and how many maps (10,000–100,000), and compare with the maps drawn in advance by `ensemble/tools/prebake.js`.
- **Share:** a link opens an enacted map's result or carries your plan; save plans as `.json` or `.csv`. Export the map and charts as PNG.
- **Data:** MGGG-States precinct shapefiles with 2008–2016 election returns, preprocessed by `ensemble/tools/build_state.py`. See `ensemble/tools/README.md` to add a state.

The neutral maps keep districts contiguous and within population tolerance, and nothing else: they don't model the Voting Rights Act, county or city splits, compactness rules or incumbency.

## Galley — typeset documents (`galley/`)

A document editor that sets Markdown and LaTeX as LaTeX-quality pages while you type, with a library of documents, templates, citations, version history, export to PDF, Word, LaTeX and more, and PDF form filling. It works offline once installed. See `galley/README.md`.
