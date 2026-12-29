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
- **Board size**: Note's 3 × 15, a Vestaboard's 6 × 22, or any custom size up to 12 × 40. Note's own messages are 3 × 15: on a bigger board they sit in the middle, and on a smaller one they're cropped around the words. Display links take `&rows=6&cols=22`, and `text=` links re-wrap to fill the board.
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

Write `# Section` lines, `[stage directions]` that are never read aloud, `*stressed words*`, `↗` and `↘` where your voice rises or falls (`↑`, `↓`, `[up]` and `[down]` work too; the prompter shows rises as green arrows and falls as red ones, at 45°), and `/` for a breath (`//` holds a little longer in Pace). The editor toolbar inserts all of these.
Voice tracking uses the browser's speech service (Apple's in Safari, Google's in Chrome), so it needs a connection. On iPhone it works best in a Safari tab.

### Cadence — a score of your delivery (`teleprompter/cadence/`)

Turn it on in the prompter's Settings → Cadence. After a take, Cue draws what you did as a score along the script, the way music is engraved:

- **The score:** your pitch as a ribbon on a staff above the words (its thickness is how loud you were), rests where you paused with their length, a pace band in words per minute under each line, and fillers marked. Tap or drag anywhere to hear that moment; zoom in and it stays sharp.
- **Against the script:** your `*stress*`, rise, fall, `/` and `//` marks are drawn on the score: solid where you delivered them, dotted where you didn't, with the reason in the summary.
- **Summary in plain sentences:** average pace and range, fastest and slowest sentences, the longest pause and the longest run without one, level-pitch stretches, fillers per minute, and how the take ran against your target length. No scores out of 100.
- **Compare:** overlay another take of the same script, or load any audio file as a reference and see it in the same notation.
- **Live strip:** an optional thin pitch and pace line at the top of the prompter. It's off by default and never in a recording.
- **Export:** the score as a PNG, the measurements as CSV (one row per word, or one per 20 ms frame).

Everything is measured on the device: pitch (McLeod method) and loudness in an AudioWorklet, nothing uploaded. Cadence keeps a 16 kHz copy of the take's audio for playback on the device. Backups include the measurements, not the audio. Word timings come from voice following; in Pace mode Cadence lines the words up with your speech approximately and says so. If you never turn Cadence on, Cue doesn't load any of it.

`teleprompter/cadence/test.html` checks the pitch, pause and pace measurements against generated audio with known values.

## Daylight — will this room get sun? (`daylight/`)

Enter an address, pick a window, wall or patch of ground, and see how sunlight and the shadows of nearby buildings move across the day and the year. No backend, no account.

- **Place:** search an address or coordinates (`42.37, -71.12`), drop a pin on a map, or use your location. **Try an example** opens Harvard Square.
- **Buildings:** footprints and heights come from OpenStreetMap. Missing heights are estimated from the number of floors or the building type and marked "Estimate". Correct any height, or **Add building** for one that's missing (or a tree). Corrections stay on the device.
- **Sun:** the sun's position is calculated to astronomical standards (the NOAA method), in the place's own time zone, so daylight saving follows local rules.
- **The 3D view:** real shadows, orbit and zoom, a time scrubber, **Play the day**, and a date control. The sun's path for the date, the solstice paths and a compass are drawn over the model, and the sky colour follows the sun.
- **The answer:** hours of direct sun at your spot, first and last direct light, what blocks it most, and a month-by-hour grid for the year. Add a second spot to compare two windows side by side.
- **Share:** the place, spots, date and time are in the link. Save the view or the year grid as an image.

It doesn't model terrain, clouds, roof shapes, balconies or reflected light, or trees and buildings missing from OpenStreetMap unless you add them. `daylight/tests.html` checks the sun calculations against published reference values. See `daylight/README.md`.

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

## Corpus — a map of everything you've read (`corpus/`)

Drop in PDFs, Markdown, text or Word files and Corpus splits them into passages, works out what each one is about with a small model running in the browser, and lays them out as a map where related ideas sit together. Nothing leaves the device.

- **Read in:** drag and drop files or whole folders. Text is split at paragraphs and headings and keeps its file and page. Scanned PDFs with no text are flagged, not silently skipped.
- **The map:** a WebGL atlas plate (a star chart in dark mode) that stays smooth at 50,000 passages. Regions and places are labelled with their most distinctive words and fade in and out as you zoom. Hover to preview a passage; click to read it in context. Colour by document, region or date.
- **Search:** by meaning ("standing armies" finds passages that never use the words), by exact words, and "More like this" from any passage.
- **Connections:** which documents overlap most, and the passages that link them.
- **List view:** everything the map does, as an accessible list.
- **Keeps your library:** stored on the device (IndexedDB), and new files are added without redoing the layout. Export the whole library as one `.corpus` file and import it elsewhere. **Delete everything from this device** removes the library and the downloaded model.
- **Try an example:** eleven Federalist Papers with the work already done, so it opens instantly.

The model is [all-MiniLM-L6-v2](https://huggingface.co/Xenova/all-MiniLM-L6-v2) (22.7M parameters, Apache-2.0), run with transformers.js on WebGPU where available and WebAssembly otherwise. It is downloaded once from huggingface.co (about 30 MB, or 52 MB for the faster WebGPU version) and cached; that download is the only request Corpus makes off the device. See `corpus/README.md`.

## Scuttle — scuttle a starship properly (`scuttle/`)

A ship-management game built around a self-destruct sequence, on a starship that does not exist. The DSV Perihelion is holding 4 km off Tethys Anchorage with 412 crew aboard and orders to scuttle. It is an original console that borrows the genre's habits (several officers must agree, two keys sit too far apart for one person, there is a point after which nobody can stop it) without copying any one film's design. The room lighting is the state: night watch at rest, amber once the console is armed, red during the countdown.

- **The orders:** get the crew off while the tugs can still reach their pods (within 25 km), put 50 km between the ship and the anchorage, purge the computer core, launch the log buoy, warn the anchorage, then scuttle. The ending grades you against all five.
- **Destruct:** lift the guard and throw the master arm switch, pass three authorizations, turn both keys within two seconds, set the fuse (30 seconds to 5 minutes, audible or silent), press and hold the four reactor interlocks in the order shown, then hold the commit button. Key in the commanding officer's code to recall. Recall closes at T−10 s, and three wrong codes lock it early.
- **Helm:** a live navigation plot with the tug and blast rings. Order a heading by dragging on the plot or with the slider, set the throttle, and the ship turns at 14° a second and accelerates for real. It keeps burning after the bridge crew have left.
- **Engineering:** ten units of reactor power between engines, pod launch rails, life support, computer core, comms and sensors. Life support has to carry whoever is still aboard; everything you give the engines comes out of something else.
- **Operations:** sound the evacuation, send the distress call, start the core purge, launch the buoy, jettison cargo, and deal with incidents as they come: jammed pod clamps, corridor fires, tripped breakers.
- **Biometrics, some of them real:** each reading is marked live or emulated.
  - *Retina* opens the sealed orders that hold the code. Press and hold for an emulated scan, or use the camera, which checks light, focus and stillness. It cannot tell whose eye it is.
  - *Keystroke cadence* is timed as the code is typed, and compared with the rhythm of whoever types the recall code.
  - *Palm* reads real pointer contacts and fails the scan if the hand drifts more than 18 px. Three fingers on a touch screen scan faster.
  - *Voiceprint* is a slider, or hum the tone into the microphone and the page tracks the pitch of your voice (any octave counts).
  - *Pulse* is emulated.
- **Sound** is synthesised with Web Audio; nothing is loaded. **Voice** uses the browser's speech synthesis where it has one.
- **Privacy:** camera and microphone are asked for only when you choose them, are processed in the page, and are released as soon as the scan ends. Nothing is recorded or sent.
- **Keyboard and assistive tech:** everything works without a pointer. Number keys fill the active keypad, Q and P turn the keys, Space or Enter held down does a press and hold, and a screen reader's click completes a hold on its own.

The physics is a toy (no fuel, no gravity) and nothing here models anything real. Reduced-motion settings calm the reactor and remove the shake and flash. "Day lighting" in the header swaps the resting palette for a pale one.
