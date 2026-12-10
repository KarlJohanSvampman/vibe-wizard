# Editable AI-assisted drum grooves

The drum-track builder includes a groove generator that creates a structured, editable clip rather than rendering a finished audio loop.

## Controls

- Style: hip-hop, house, techno, breakbeat or funk.
- Length: 1, 2, 4 or 8 bars.
- Complexity: sparse, balanced or busy with a final-bar fill.
- Swing: straight, light swing or shuffle.

The generated clip uses the project's current tempo and is attached to the selected drum track. Each hit is represented as a note-on/note-off event with its own MIDI pitch and velocity, so the piano roll can edit, move, resize or delete individual hits. The generated clip remains separate from the drum-kit samples; changing the kit changes the sound without destroying the pattern.

Generation is currently local and procedural: style templates, controlled variation and a seed produce repeatable patterns. It does not call an external text-generation model. This gives us an editable foundation to connect to AI arrangement suggestions later without locking users into flattened audio.
