# AI Integration

## First AI workflow: prompt to playable sample

The first concrete integration uses **ElevenLabs SFX v3 text-to-sound generation** through a local FastAPI gateway. We explicitly select `eleven_text_to_sound_v3`: ElevenLabs announced it on November 2, 2026, and has marked SFX v2 for removal on March 1, 2027. ElevenLabs accepts a natural-language sound description and returns generated audio. Its Sound Effects API also documents musical components such as drum loops, bass lines, vintage brass stabs, and synth pads. The API currently supports generation durations up to 30 seconds and returns MP3 by default. SFX v3 has better handling for multipart prompts and musical/vocal content than v2. ElevenLabs documents a cost of 40 credits per second when an explicit duration is requested, so the UI warns about usage and defaults to a three-second sample. Check the current account pricing before generating. See the [official Sound Effects API reference](https://elevenlabs.io/docs/api-reference/text-to-sound-effects/convert) and [capability guide](https://elevenlabs.io/docs/overview/capabilities/sound-effects).

Workflow:

1. Start the local Python gateway with a server-side `ELEVENLABS_API_KEY`.
2. Open the **AI Sound Generation** panel in Vibe-Wizard. Its default service URL is the same-origin path `/api`. Vite proxies that path to the loopback-only FastAPI gateway.
3. Describe the sound and choose a duration from 1 to 30 seconds.
4. Vibe-Wizard submits an asynchronous job, polls progress, and downloads the generated audio.
5. The browser validates the audio MIME type, non-empty content, and 25 MB size limit.
6. The audio and provenance (prompt, provider adapter, job ID, and creation time) are written to the local IndexedDB asset store.
7. A new Sampler track is created and loaded. The sample plays chromatically with MIDI note 60 as its root.

The generation workflow is deliberately outside the real-time audio graph. Provider latency or failure cannot interrupt playback of existing tracks.

## Run the included local gateway

Requirements: Python 3.11+.

```bash
python -m venv .venv
# Windows PowerShell:
.venv\\Scripts\\Activate.ps1
# macOS/Linux:
source .venv/bin/activate
pip install -r server/requirements.txt
```

Copy `.env.example` to `.env` and set `ELEVENLABS_API_KEY`. The gateway loads this file on startup. The API key is used only by the Python process; it is never placed in a Vite variable, project snapshot, or browser request.

```bash
python -m uvicorn server.ai_gateway:app --reload --host 127.0.0.1 --port 8787
```

Run Vibe-Wizard separately with `npm run dev`. The Vite development server listens on port 8081 and proxies browser requests under `/api` to `http://127.0.0.1:8787`. This keeps the browser on one origin, including an HTTPS Quest session, while the gateway itself remains bound to loopback. CORS is only needed for clients that bypass the Vite proxy. The gateway keeps job results in memory for up to 30 minutes. It is intended for a single local process; use a durable queue and authenticated reverse proxy before deploying it to a shared or public network.

Environment variables:

- `ELEVENLABS_API_KEY` — required server-side secret.
- `ELEVENLABS_MODEL_ID` — defaults to `eleven_text_to_sound_v3` (recommended; v2 is deprecated and scheduled for removal on March 1, 2027).
- `ELEVENLABS_OUTPUT_FORMAT` — defaults to `mp3_44100_128`.
- `ELEVENLABS_PROMPT_INFLUENCE` — defaults to `0.35`, valid range 0..1.
- `CORS_ORIGINS` — comma-separated browser origins; default includes localhost port 8081.

The gateway uses an in-memory job queue with a 20-job cap, 30-minute retention, and 25 MB result cap. Run one worker process. It handles provider authentication, provider request formatting, and transient job state. A later production version should move jobs/assets to durable storage and add user authentication, rate limiting, per-user quotas, and cancellation. Production must expose the gateway behind an authenticated same-origin HTTPS reverse proxy; Vite's development proxy is not part of the production bundle.

## Browser/provider architecture

The browser depends only on the `AudioGenerationProvider` interface. `HttpAudioGenerationProvider` speaks a provider-neutral job protocol. The FastAPI gateway currently adapts that protocol to ElevenLabs, but a future gateway can use a self-hosted model, ComfyUI, another hosted provider, or an internal inference service without changing the DAW.

### Submit

`POST {baseUrl}/audio/generations`

```json
{
  "prompt": "A warm evolving analog bass, soft attack, subtle tape saturation",
  "durationSeconds": 6,
  "outputFormat": "mp3"
}
```

Return HTTP 202 with:

```json
{ "jobId": "job_123" }
```

### Poll

`GET {baseUrl}/audio/generations/{jobId}`

Queued/running:

```json
{
  "status": "running",
  "progress": 10,
  "message": "Generating audio with ElevenLabs"
}
```

Completed:

```json
{
  "status": "succeeded",
  "result": {
    "downloadUrl": "/api/audio/generations/job_123/result",
    "fileName": "vibe-wizard-job_123.mp3",
    "mimeType": "audio/mpeg"
  }
}
```

Failed jobs return `status: "failed"` and a user-readable `message`. The browser polls every 1.5 seconds for up to 10 minutes. It sends no provider credentials and uses `credentials: omit`.


## Prompt-conditioned sample transformation

The Sampler editor can create a new variation from the selected sample. This workflow uses the Eleven Music API (Music v2.5), not the text-to-sound SFX endpoint:

1. Select a Sampler track and enable audio.
2. Set the sample start/end region in the Sampler editor. That region is used as the conditioning reference (up to 30 seconds).
3. Describe the desired variation, choose an output duration (3–30 seconds), and choose source influence.
4. The local gateway uploads the source audio to `POST /v1/music/upload`, then calls `POST /v1/music` with a one-chunk composition plan and a `conditioning_ref`.
5. The returned variation is saved as a separate local audio asset and a new Sampler track. The source track and asset are not modified.

This requires Eleven Music API access on the configured ElevenLabs account (the Music API is available to paid subscribers). The gateway uses the existing server-side `ELEVENLABS_API_KEY`; no additional browser secret is introduced. Uploaded audio is sent to ElevenLabs and is subject to its audio upload and copyright-screening rules. ElevenLabs documents a charge for the upload equivalent to a song generation, in addition to the subsequent generation; check current account pricing before using this workflow. Only upload audio you have the rights to use.

**Important limitation:** Audio Reference and conditioning guide a new generation's sound, production style, instrumentation, tempo, and mood. They do not copy or remix the source sample, and they are not a reliable genre-transfer tool. Treat the result as a new variation inspired by the source, not a destructive edit or exact melody-preserving transformation. The source sample remains untouched.

The current gateway accepts source files up to 25 MB and conditions on a selected region no longer than 30 seconds. The generated result is capped at 25 MB and is retained locally in IndexedDB after download. The gateway's temporary job result remains in memory for 30 minutes.

### SunoAPI vocal-conditioned accompaniment gateway (experimental)

The local gateway now exposes a provider adapter for SunoAPI.org Add Instrumental:

- POST /api/audio/vocal-accompaniments accepts a JSON uploadUrl plus title/style tags and generation controls.
- GET /api/audio/vocal-accompaniments/{jobId} polls the local job.
- GET /api/audio/vocal-accompaniments/{jobId}/clips/{clipId} downloads a completed result.

Configure SUNOAPI_API_KEY in the server .env; the key never reaches browser code. Optional SUNOAPI_BASE_URL defaults to https://api.sunoapi.org. The provider endpoint requires a publicly accessible HTTPS source audio URL and title, tags, negativeTags, and callBackUrl fields. The gateway polls the documented record-info endpoint instead of relying on callbacks. The callback field is documented as required; confirm with SunoAPI support what valid callback target is accepted for polling-only use before making paid requests. Do not configure a fake callback URL in production.

The gateway polls every 20 seconds, downloads completed audio promptly, and retains results in local memory for 30 minutes. SunoAPI documents V6, V6_WILD and V6_MINI models and 14-day provider-side result retention. Review provider pricing, retention and data-processing terms before uploading recordings. This first adapter milestone accepts an already-public HTTPS URL; it does not yet upload a local browser File to temporary storage or automatically add results to the DAW. Never make a private vocal recording publicly accessible without explicit consent.

Official references: https://docs.sunoapi.org/suno-api/add-instrumental ; https://docs.sunoapi.org/suno-api/get-music-generation-details ; https://docs.sunoapi.org/suno-api/add-instrumental-callbacks

## Sample storage and provenance

Generated sample bytes live in the separate IndexedDB database `vibe-wizard-audio-assets`, not in project JSON. The project stores a stable asset ID and filename. Each generated sample also stores its prompt, provider ID, job ID, and creation time so it can later be searched, regenerated, or transformed. Clearing browser site data removes local sample assets.

## Security boundaries

Never ship hosted-provider secrets in the browser bundle or project document. The included gateway defaults to binding on `127.0.0.1`; do not expose it to the public internet as-is. CORS is not authentication. For LAN or hosted use, place it behind authentication and rate limiting, and keep secrets in the server environment. Avoid putting secrets in `VITE_*` variables because those are bundled into browser code.

## Next AI milestones

- Audio-to-audio transformation of a selected local sample.
- Text-assisted synth patch design that outputs validated parameter presets.
- Instrument package generation with key/velocity zones, loop points, envelopes, filters, tuning, and preview.
- Sound library search/tagging and provenance-aware reuse.
- Composition and arrangement assistance using the existing project model, with explicit user approval before applying edits.


## Vocal-to-Beat Studio (in progress)

The first implementation slice is a provider-independent vocal-guide analysis module at `src/ai/VocalGuideAnalysis.ts`. It accepts decoded mono PCM and sample rate, then reports duration, peak/RMS level, up to three tempo candidates, and coarse phrase regions based on the amplitude envelope. It never alters the source recording. Tempo is deliberately presented as a suggestion: vocal phrasing is often syncopated and can produce half-time/double-time ambiguities.

The next UI slice should let the user import or record a vocal, decode it locally, display the waveform and phrase regions, audition the original, and manually override the suggested BPM before generation. Key detection is not yet included; a reliable vocal key estimate needs pitch tracking and confidence reporting rather than a guess from noisy polyphonic material.

### Vocal-conditioned accompaniment provider research

A dedicated add-instrumental API is documented by SunoAPI.org. It accepts a publicly accessible vocal/audio URL plus style tags and returns an asynchronous task ID; the task can be polled through its record-info endpoint. This is a third-party API wrapper, not an ElevenLabs feature, and must be treated as an optional provider adapter pending account access, pricing, rights/retention review, and an end-to-end quality test. Do not route vocal files to it without explicit user action. See the [Add Instrumental API](https://docs.sunoapi.org/suno-api/add-instrumental) and [task status API](https://docs.sunoapi.org/suno-api/get-music-generation-details).

ElevenLabs Music Audio Reference remains unsuitable as the sole vocal-to-beat engine: it guides sound/style and does not promise to preserve or accompany the uploaded vocal. Its stem-separation API can still be evaluated as a separate downstream step, but separation should not be conflated with accompaniment generation.

Planned sequence:

1. Vocal import/record, waveform, phrase regions, editable BPM (current analysis foundation).
2. Provider adapter for vocal-conditioned instrumental generation, keeping the original vocal as a separate project track.
3. Stem separation and import of each returned stem as an independent project track with provenance.
4. Drum-hit detection/slicing into Sampler assets, followed by optional MIDI reconstruction.

Generated accompaniment is not considered finished until the original vocal and generated parts are aligned in the arrangement and remain independently editable.


## Prompt-to-Instrument packages (foundation)

Vibe-Wizard now has a provider-neutral instrument package contract in `src/audio/InstrumentPackage.ts`. A package is a manifest over audio assets in the existing IndexedDB asset store; it does not embed large audio files in project JSON. Each sample zone maps an asset to a MIDI note/root-note range, velocity range, and articulation, with optional loop points and round-robin grouping. The resolver selects a matching zone at note-on time.

The initial controller mapping is:

- Keyboard instruments (piano, electric piano, organ, synth): piano keys.
- Drum kits and percussion: individual pads, using one-shot zones.
- Guitar and bass: the planned fretboard controller, with per-fret/per-string note assignment.
- Clarinet, trumpet and other wind instruments: the planned wind-controller layout, with breath and expression controls.
- Violin and other bowed strings: the fretboard layout with a bow articulation, allowing bow direction/pressure to become expression inputs.

The generation plan describes the family, MIDI range, velocity-layer count, articulations and prompt. It is intentionally separate from any one sound-generation vendor: later adapters can generate individual notes, velocity layers, drum one-shots or articulations and store each result as an ordinary audio asset. A package is only playable when its referenced assets exist and have been auditioned. The current commit adds the data contract, plan builder, validation and zone resolver; it does not yet generate a complete multisample set or add the instrument-builder UI.

For realistic sampled instruments, use multiple velocity layers for keyboards and expressive instruments, one-shots for drums, and separate articulations for plucked/bowed/breathed sounds. Do not silently stretch one generated note across an entire keyboard and present it as a complete sampled instrument.


### First instrument target: prompt-generated drum kits

`src/audio/DrumKitPreset.ts` defines a GM-compatible starter pad map and expands a single kit/style prompt into one isolated one-shot generation brief per pad. The initial layout includes kick, side stick, snare variants, clap, closed/open/pedal hats, toms, crash, ride, ride bell and percussion. Each generated hit is intended to become its own audio asset and then a one-shot sample zone in an `InstrumentPackage`, addressed by the pad's MIDI note. This is a generation-plan/data layer only: it does not yet invoke a paid audio provider, create audio files, or expose a drum-kit builder UI.


### Prompt-generated drum kit execution workflow

The browser-side generateDrumKit() workflow now connects the existing ElevenLabs SFX-backed AudioGenerationProvider to the drum-kit plan and sample store:

1. Expand the kit/style prompt into one isolated SFX prompt per configured pad.
2. Generate each hit independently (default two concurrent requests; configurable up to four).
3. Store each returned audio file in the existing IndexedDB asset store with provider/job/prompt provenance.
4. Assemble a drum-pad InstrumentPackage with one one-shot MIDI zone per pad.
5. Report per-pad progress to the calling UI.

The workflow accepts an AudioGenerationProvider, so it is not coupled to ElevenLabs. API keys remain on the Python gateway. If a generation fails, assets already saved by that run are deleted from local storage; provider usage already incurred is not reversible. The workflow currently returns the assembled manifest and assets to its caller; it does not yet save the instrument manifest into project state, expose the builder UI, or wire the package into the live drum-pad instrument runtime. A UI should make the estimated provider usage clear before starting a full kit generation.


### Prompt-to-Drum-Kit UI and playback

Drum instrument tracks now expose a kit-style prompt builder in the Instrument editor. The workflow uses the configured provider-neutral audio-generation service to generate the standard 16-pad kit as independent one-shot samples, stores each sample in the existing IndexedDB audio asset library, and persists the MIDI-note-to-asset-ID mapping on the project track. Drum tracks load those samples into the shared Web Audio engine when audio is enabled or when a saved project is reopened. Mapped MIDI notes play their corresponding original-pitch sample; unmapped notes retain the built-in synthesized fallback. Regenerating a kit replaces the track mapping while leaving the previously generated audio assets available in the asset browser.


### Prompt-to-Keyboard-Instrument

The piano instrument editor can generate a sampled keyboard instrument from a name and style prompt. The workflow requests five isolated sustained notes (C2, C3, C4, C5, C6), stores each generated sample in the audio asset library, and maps the root notes across MIDI 36–95. The project track persists the root-note-to-asset-ID mapping; on reload, the shared AudioEngine decodes the samples and selects the nearest root note, transposing it to the played pitch. Sample playback uses a sustain loop region and responds to note-off. The built-in synthesized piano remains the fallback when no generated keyboard samples are assigned.

### AI-generated editable drum grooves

The drum-track editor can ask the configured audio-generation provider for a drum-only loop at the current project tempo. The requested duration follows the selected 1, 2, 4 or 8 bars and must remain within the gateway's 30-second limit. The browser decodes the returned audio locally, detects transient regions, and uses spectral/decay heuristics to suggest kick, snare, hi-hat or percussion MIDI pitches.

The generated audio loop is retained as a separate provenance-tagged sample-library asset. A second, editable MIDI-style clip is placed on the selected drum track. This is an approximate transcription, not guaranteed source separation or authoritative instrument recognition: dense, layered or reverberant loops can be misclassified, and the user should review and edit the notes in the piano roll. The original generated audio remains available for audition/reference even when the transcription is edited.

### Velocity-layered AI keyboard instruments

Keyboard instrument generation now requests five anchor pitches (C2, C3, C4, C5 and C6) at three distinct dynamics: soft, medium and strong. The 15 generated samples are mapped into note zones and non-overlapping MIDI velocity bands (1–42, 43–84 and 85–127). On playback, the engine chooses the nearest pitch anchor and then selects the velocity layer matching the incoming note velocity. Existing projects that only contain the earlier root-note-to-asset map continue to load as single-layer instruments.

This improves dynamic timbre changes; it does not yet create a full chromatic multisample library. Notes between anchors are still pitch-shifted, and loop points remain the current generic sustain-loop defaults. Generation makes 15 provider requests, so review account pricing before starting. The saved instrument manifest retains each layer's zone mapping and sample provenance.
