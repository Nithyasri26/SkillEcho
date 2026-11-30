# SkillEcho

**When experience leaves, the knowledge should stay. Just talk.**

SkillEcho is a voice-first web app for the *India Runs on Voice* hackathon (Inclusive education / Livelihoods).
Experienced mechanics, electricians, carpenters and farmers save what they know **by talking in their own language**.
The app asks follow-up questions and turns the talk into a step-by-step guide. Young workers later **ask by voice** and
hear the guru's method, one step at a time. Nobody has to type.

## Run it (no API keys, no secrets)

```bash
docker compose up --build
# open http://localhost:3000 in Chrome or Edge
```

Without Docker (Node 18+, no npm install needed, there are no dependencies):

```bash
node server.js          # http://localhost:3000
node test/test.js       # 17 tests: engine + full voice flows
```

Environment variables: **none required**. Optional: `PORT` (default 3000), `DATA_DIR` (default `./data`).

## How to try the core flow (about 2 minutes)

Use **Chrome or Edge** and allow the microphone. (Voice recognition needs `localhost` or HTTPS.)

**Learn:** tap *Learn*, say *"Bike start nahi ho rahi, kick marne par bhi"*. The app finds the guide by meaning, offers it,
and reads one step at a time. Say *next*, *repeat*, *slowly* or *kyun* (why). At the end say yes or no to "did this solve your problem?"
(this feeds the "% solved" number on the page).

**Teach:** tap *Teach*, say what skill you teach, then explain freely. The app asks only the follow-up questions it still needs
(signs, tools, cause, warnings; up to 6), repeats back any number or part it heard ("I heard 14 millimetre spanner. Correct?"),
reads the guide back, and lets you fix one step ("step 2 galat hai") without redoing everything. Then it saves.

**No microphone or no Chrome?** Open "No microphone? Type to test" and type what you would say. The same flows run.

## Interface and accessibility

- Mobile first: three numbered steps (language, Teach or Learn, talk), a big mic button, large touch targets.
- Quick buttons (Yes, No, Next, Repeat, Slow, Why) work without a voice, so noisy workshops and silent phones still work.
- Text size buttons (A- / A+), high contrast, light and dark mode, keyboard focus, screen reader labels, reduced motion.
- A short "Before you teach" form asks name, work and city and a consent tick. "About & privacy" explains what is saved.
- The app shell works offline (service worker). Guides and the library are cached on the phone.

## What the app does when things go wrong

| Situation | What happens |
|---|---|
| Background noise (low recognition confidence) | Says "It is loud here, please come closer to the phone." On a second noisy attempt it keeps the text and marks the guide **Needs a second check**. |
| Silence | Says "I am listening. Take your time." and waits (gives up after 3 tries). |
| Accent or misheard numbers/parts | Numbers with units and part names are read back for a yes/no. On "no" the user repeats just that item. |
| Mixed languages | Never forced into one language. English words inside Hindi/Tamil/etc. text are kept as spoken and highlighted. |
| Filler words ("umm", "matlab") | Removed from the cleaned text, like Wispr Flow does for dictation. |
| User interrupts | Tapping the mic while the app speaks stops it and listens. |
| No internet | The finished guide is saved on the phone and synced automatically when back online. |
| Unsafe advice (current, pesticide, heat) | Steps are marked red, and the guru must confirm each safety warning before saving. |
| No guide matches | The question is added to the **Gurus wanted** list for teachers to answer. |
| Mic blocked / unsupported browser | Falls back to typed input so the flow still works. |

## How it is built

- `server.js`: tiny Node server, JSON file storage, no dependencies.
- `public/engine.js`: transcript cleaning, command understanding, follow-up question logic, guide builder, search by meaning (synonyms + TF-IDF).
- `public/flows.js`: the Teach and Learn conversations. They only use `say()` / `listen()`, so they are tested with scripted voices in `test/test.js`.
- `public/app.js`: browser voice (Web Speech API for listening and speaking), UI, offline queue.
- `public/i18n.js`: spoken prompts in Hindi, Tamil, Bengali, Marathi, Telugu and English.
- The speech input is one swappable module (`makeIO` in `app.js`). It uses the browser Web Speech API today. Wispr Flow dictation can be used in its place.

## Honest limits (it is a prototype)

- Speech recognition and voices come from the browser. Quality for each language and accent depends on the device and the browser, and Chrome's recognizer sends audio to Google.
- Follow-up questions use keyword rules, not an AI model, so the app runs with no keys. A language model would ask smarter follow-ups.
- Spoken prompts for languages other than English and Hindi, and the three demo guides, were drafted with AI help. **They need review by native speakers and trade experts before real use.** Demo guides are labelled "Demo sample".
- Guides are not yet reviewed by a second expert. The "Needs a second check" badge and red safety steps are the first step toward that.
- We store the guru's words as text, not audio.

## Next steps

Second-expert review queue, audio per step, a language model for follow-ups, WhatsApp entry point, and more of India's 22 languages.
# SkillEcho
