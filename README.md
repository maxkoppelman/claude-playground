# claude-playground

## Note — Vestaboard control panel (`vestaboard/`)

A phone-friendly web app for a Vestaboard Note (3 × 15 split-flap board): type or paint on the board, templates, countdowns, habit and counter trackers, stocks (Finnhub), weather (Open-Meteo), a focus timer, games, live rotation, timed messages and history.

- Open the GitHub Pages address on your phone, then **Share → Add to Home Screen** to install it.
- On first launch, paste your Vestaboard Read/Write API key. It's stored only on that device; **no key lives in this repo**.
- Data (templates, habits, countdowns…) is per device. Use Settings → Backup to move it between devices.

## Cue — teleprompter (`teleprompter/`)

A teleprompter for iPhone and Mac that follows your voice, or scrolls at the words-per-minute pace you set.

- **Follow voice:** speech recognition listens as you read and the reading line glides to the next word you're about to say. Ad-libs make it wait rather than jump; big jumps must be heard twice before it moves. Turn it off any time and it switches to Pace.
- **Set pace:** exact words per minute (60–260). `[pause]` holds for 1.5 s (`[pause 3]` for 3 s). "Wait while I'm silent" holds the scroll until it hears you talk.
- **Camera and video:** show the front camera (or any camera, including an iPhone via Continuity Camera on a Mac) behind the text and record clean takes. The text is never in the recording. Or play a video file behind the text for voice-overs.
- **Phone in front of the screen:** mark where the phone sits and the text flows around it, above it or beside it.
- **Eye line:** reading line position, narrow columns, and one-tap setups for phone selfie, laptop webcam, phone in front and prompter glass (mirrored).
- **Float:** the prompter in an always-on-top window over Zoom, Meet or Photo Booth (Chrome on a Mac uses Document Picture-in-Picture; Safari uses video picture-in-picture).
- **Control:** keyboard, presentation clickers, foot pedals, gamepads, or a second phone as a remote (pair with a QR code).
- **Scripts** stay on the device. Import `.docx`, `.md` or `.txt`; back up to JSON.

Write `# Section` lines, `[stage directions]` that are never read aloud, and `*stressed words*`.
Voice tracking uses the browser's speech service (Apple's in Safari, Google's in Chrome), so it needs a connection. On iPhone it works best in a Safari tab.
