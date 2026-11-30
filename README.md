# FrequentZs

A static web app for playback, tone creation and session editing. Home starts with the three frequency-flow plans. Use the library to add built-in or saved sessions to Home. The library also includes Wind down, Focus and Sound only under Starter sessions. The tone picker includes ten reference pairs. There are no runtime dependencies outside the browser.

The Library has Sleep, Body, Mind, Spirit, and Focus & Study filters. Rain Only, Body Scan (with written stage cues), Quiet Study, 6 Hz Quiet Meditation, and the Chakra Tones collection are built-in presets that support playback, editable copies, and Home pins. Chakra Tones includes seven individual sine tones and a continuous Seven Chakra Journey.

## Run and check

From the project root:

```sh
node --test
python3 -m http.server 8080 --bind 127.0.0.1 --directory dist
```

Open http://localhost:8080. Service workers and offline caching require localhost or HTTPS.

## Playback decisions

- Headphones are the first-use default. The app remembers the selected output in this browser. The stereo check plays left and then right.
- Confirm a safe place to listen on entry. The browser remembers confirmation for 24 hours. After expiry, the next start or resume asks again. The quick guide links to a sourced overview of binaural beats, harmony and EEG bands.
- Pick the duration before starting. Shorter starter durations scale the stage boundaries. Built-in tone stages glide over five seconds and starter playback ends with a ten-second fade.
- Choose a background sound in the Mixer, then adjust its volume. It starts at 15% and moves in one-percentage-point steps. Background changes affect current playback and keep its position. The original session keeps its saved mix.
- The audio clock controls playback, pause, resume and the endpoint. The visible countdown follows that clock. Stop and Escape stop playback.
- Back from playback opens the mini-player, so playback can continue while browsing, editing or creating tones.
- Replay uses the saved session and duration with the currently selected output and background level. Opening or reloading the app waits for a Play action.
- A reported interruption or device change can pause playback. Browsers differ in which route events they expose. Headphones and speakers are user choices.
- The editor uses sine waves for a single shared tone, separate left/right binaural tones, or two tones mixed to both channels. There is also a background-only mode. Centre/difference uses right minus left. EEG labels classify the absolute difference. New tone stages use a five-second glide by default, shortened to fit stages of five seconds or less. A zero final fade still uses a short de-click.
- Live waveform traces come from audio samples. Individual tones share the audible master envelope, and the combined trace measures the digital mix. Hardware output and device volume are downstream of these probes.
- Create tone lets you preview, play or save a single tone or a frequency pair. Named tones are reusable in compatible session stages. In the Left / right binaural editor, difference changes leave the centre and channel order intact.
- Session playback supports named stages, repeats, stage jumps, seeking, a sleep cutoff and a queue. The mixer and live frequency shift apply to the current playback. Playback progress uses the Web Audio clock.
- Copy a frequency-flow plan to edit it, or paste a stage table in CSV, tab-separated or Markdown format. The fixed-left frequency mode holds the left frequency constant when adjusting the beat. Stage tables can also be downloaded from the library.
- Voice and ambience assets are kept in local browser storage. You can record a dry voice take, import audio, set its placement and repeat, or download the source. Clips are limited to three minutes and 24 MB per file.
- WAV exports render at 48 kHz, stereo 24-bit PCM using the session and its audio clips with the default mixer balance. Excerpts are available up to 120 seconds. Full-session export writes in blocks on browsers that offer a save-file picker. Other browsers can download a full WAV up to 64 MB. Backups carry sessions, named tones and referenced clips across devices.
- The preview plays up to the first 12 seconds. Save stores a validated session on the current device. JSON import opens a copy for review. JSON downloads are editable session definitions with no audio embedded.

## Continuous journeys

- Choose **Sessions** or **Journeys** on Home. Journeys use independent checkpoint times for centre and beat or direct left and right frequencies. Checkpoints interpolate across the full interval. The five-second glide remains a manual live adjustment.
- In a staged session editor, select **Journey** to convert the current draft. Conversion keeps the total duration, combines consecutive identical tones and puts the final distinct tone at the end. Saving a different editor mode creates a separate copy.
- Drag a point or enter its time and value directly. Change the duration to rescale the timeline, or use Reverse. Optional tracks automate the master, tone, background and voice levels and stereo balance. These multiply the regular mixer settings.
- The live timeline charts the programmed beat, and readings include live tuning. The waveform viewer shows the synthesized output. The app uses a shared mix for playback and WAV export.

## Install on a phone

Open the published private site in the full browser and sign in if prompted. In Chrome on Android, choose Install or Add to Home screen from the menu. In Safari on iPhone, use Share, Add to Home Screen, then Open as Web App if offered. Both paths use the same web build.

## Physical phone release gate

Use the browser and installed version separately where installation is supported. Record the device, OS, browser, version, audio route and the result for each case.

1. Start the 10-minute headphone Wind down. Lock the phone for the full session. Confirm uninterrupted playback, an audible fade and silence at the end.
2. Repeat with the screen locked. Disconnect the headphones midway. Confirm playback stops or pauses without leaking onto the speakers. Inspect the available recovery controls.
3. Interrupt a new session with a real phone call. Confirm playback goes quiet and that resuming requires an explicit action after the call.
4. Return to the app after it is closed. Confirm the last session can be replayed and remains silent until Play.
5. After the app reports offline availability, enable aeroplane mode and reopen it. Confirm that Sound only starts and stops at the planned time.
6. Listen over wired headphones, Bluetooth and speakers. Check the stereo test, pink-noise loop, level changes and the fade. Note the first action that took extra effort.

If a target phone cannot pass the locked-screen and route cases in its browser, build the native playback adapter before advertising support for those cases.
