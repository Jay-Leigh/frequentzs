# FrequentZs Nature EQ

Nature EQ is a standalone, offline audio-authoring tool. It runs on Node.js with FFmpeg on PATH. Set `NATURE_EQ_FFMPEG` to a local executable path to select a different FFmpeg build. It reads local files and requires no browser, account, audio device, or network service.

## Use from a shell or an agent

Run these from the repository root. Commands emit one JSON object to stdout. Failures emit a JSON error to stderr and return a nonzero exit code. Existing outputs are protected. Use a new output name for each audition.

```powershell
node tools/nature-eq/cli.mjs help
node tools/nature-eq/cli.mjs analyze --input rain.wav --start 3 --duration 12 --low 100 --high 1500 --spectrum
node tools/nature-eq/cli.mjs validate --recipe chord.json
node tools/nature-eq/cli.mjs render --input rain.wav --recipe chord.json --duration 12 --solo 2 --output band-2.wav
node tools/nature-eq/cli.mjs compare --input rain.wav --recipe chord.json --duration 12 --output processed.wav --dry-output dry.wav
node tools/nature-eq/cli.mjs measure --input processed.wav
```

Analyze both the unprocessed and processed selections with `--spectrum` to compare spectra. Frequency suggestions use average local prominence and how consistently peaks recur across overlapping windows. Stereo power is combined after each channel's spectrum is measured. `windowShare` describes recurrence, and `noteHz` gives the nearest 12-tone equal-tempered pitch at A4 = 440 Hz. A broadband recording can return an empty suggestion list. Check the recording and spectrum before treating a recurring peak as a natural resonance. Machinery and recording noise can also create persistent tones.

## A recipe

```json
{
  "version": 1,
  "mode": "resonate",
  "ceilingDb": -15,
  "outputGainDb": 24,
  "fadeSeconds": 0.3,
  "bands": [
    {
      "hz": 207.65,
      "q": 48,
      "gainDb": 12
    },
    {
      "hz": 246.94,
      "q": 46,
      "gainDb": 16
    },
    {
      "hz": 311.13,
      "q": 46,
      "gainDb": 17
    }
  ]
}
```

- `eq` applies a series of parametric bell filters. Soloing a bell auditions the input around its frequency.
- `isolate` uses two cascaded band-pass stages per selected frequency, then mixes the bands in parallel. Keep the measured frequencies to retain those parts of the original recording.
- `resonate` excites a narrow band-pass resonator per chosen pitch from the recording. Tune `hz` to the desired chord and audition the bands individually before balancing them. Higher `q` narrows the response and increases ringing.

A render preserves the source timing and creates a 48 kHz, 24-bit stereo WAV. The source window can be up to 120 seconds. Start and end fades are applied inside that window. `outputGainDb` is explicit makeup gain and defaults to zero. The renderer measures the result and reduces its overall gain as needed to meet `ceilingDb`. The `compare` command further attenuates both takes to the quieter achievable RMS level. That makes A/B balances repeatable. Perceived loudness can still vary with spectrum.

The ceiling is an offline digital **sample-peak** ceiling in dBFS. It has no calibration to headphone output. Journey playback and its shared output ceiling are separate integration work.

Use `analysis.mjs` and `render.mjs` directly for programmatic analysis or batch rendering from Node. Each CLI invocation is independent and can run as a background process with explicit input and output paths.

Run `node --test tools/nature-eq/nature-eq.test.mjs` to verify the tool. The audio test uses a generated stereo fixture and runs when FFmpeg is available.

## Review the ten-sound collection

From the repository root, run `node tools/nature-eq/review-server.mjs` and open [the local review page](http://127.0.0.1:4317/). It loads the sibling `nature-eq-local/chord-library` folder. You can pass a different library folder as the first argument. The server listens on loopback. Use Ctrl+C to stop a server started in a terminal.

Select a recording to play its starter chord. Expand **Level-matched comparison** to compare the dry excerpt and its tuned version at the same measured RMS. Change band frequencies, Q, or gain, transpose the full chord, or solo a band. **Render edit** uses the same offline engine as the CLI. Download the edited WAV or save the recipe with its source and license details.

The library folder includes original recordings, 24-bit WAV auditions, matched A/B pairs, and a `library.json` manifest with credits and modification notes. Share-alike source entries keep their listed license on the transformed audio when redistributed.
