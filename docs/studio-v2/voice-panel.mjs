import { getClip, registerClip } from './audio-assets.mjs';
import { downloadFile } from './wav.mjs';
import { MAX_CLIP_SECONDS } from './sessions.mjs';

export function setupVoice(form) {
  const $ = selector => document.querySelector(selector);
  const fields = form.elements;
  const voicePanel = $('#voice-settings');
  const status = $('#voice-status');
  const ambientStatus = $('#clip-status');
  const record = $('#record-voice');
  const finish = $('#finish-voice');
  const remove = $('#remove-voice');
  const download = $('#download-voice');
  const supported = Boolean(navigator.mediaDevices?.getUserMedia && globalThis.MediaRecorder);
  let ambience = null;
  let voice = null;
  let recorder = null;
  let stream = null;
  let timeout = 0;
  let revision = 0;
  let pending = false;
  let waitingForMic = false;

  function refresh() {
    $('#ambient-file-field').hidden = fields.background.value !== 'file';
    $('#ambient-file-name').textContent = ambience?.name ?? 'Choose audio';
    $('#voice-file-name').textContent = voice?.name ?? 'No clip attached';
    $('#voice-placement').hidden = !voice;
    remove.hidden = !voice;
    download.hidden = !voice;
    record.hidden = !!recorder;
    record.disabled = !supported || pending || !!recorder;
    if (!supported) record.title = 'Microphone recording is unavailable in this browser. Import a clip instead.';
    finish.hidden = !recorder;
    finish.disabled = recorder?.state === 'inactive';
  }

  function setVoice(asset, saved = null) {
    voice = asset;
    fields.voiceStart.value = saved?.start ?? 0;
    fields.voiceFrom.value = saved?.trimStart ?? 0;
    fields.voiceTo.value = saved?.trimEnd ?? asset?.duration ?? 0;
    fields.voiceRepeats.value = saved?.repeats ?? 1;
    fields.voiceGap.value = saved?.gap ?? 0;
    fields.voiceDuck.checked = saved?.duck ?? true;
    refresh();
  }

  function stopTracks() {
    for (const track of stream?.getTracks() ?? []) track.stop();
    stream = null;
    clearTimeout(timeout);
  }

  function cancel() {
    revision++;
    if (recorder?.state === 'recording') recorder.stop();
    stopTracks();
    recorder = null;
    pending = false;
    waitingForMic = false;
    refresh();
  }

  function open(session) {
    cancel();
    ambience = session?.ambience ?? null;
    setVoice(session?.voice?.asset ?? null, session?.voice);
    fields.script.value = session?.script ?? '';
    status.textContent = '';
    ambientStatus.textContent = '';
  }

  async function importFile(event, kind) {
    const [file] = event.currentTarget.files;
    event.currentTarget.value = '';
    if (!file || pending || recorder) return;
    const task = ++revision;
    const message = kind === 'voice' ? status : ambientStatus;
    pending = true;
    refresh();
    message.textContent = 'Opening audio…';
    try {
      const asset = await registerClip(file, file.name || 'Audio clip');
      if (task !== revision) return;
      if (kind === 'ambience') ambience = asset;
      else setVoice(asset);
      message.textContent = 'Attached ' + asset.name + '.';
    } catch (error) {
      if (task === revision) message.textContent = error.message;
    } finally {
      if (task === revision) {
        pending = false;
        refresh();
      }
    }
  }

  record.addEventListener('click', async () => {
    if (pending || recorder || !supported) return;
    const task = ++revision;
    pending = true;
    waitingForMic = true;
    refresh();
    status.textContent = 'Waiting for microphone access…';
    try {
      const input = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true } });
      if (task !== revision) {
        for (const track of input.getTracks()) track.stop();
        return;
      }
      waitingForMic = false;
      stream = input;
      const chunks = [];
      const capture = new MediaRecorder(stream);
      recorder = capture;
      capture.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      capture.onerror = () => {
        if (task !== revision) return;
        cancel();
        status.textContent = 'Recording was interrupted. You can try again or import audio.';
      };
      capture.onstop = async () => {
        if (task !== revision) return;
        stopTracks();
        recorder = null;
        pending = true;
        refresh();
        status.textContent = 'Preparing voice recording…';
        try {
          const blob = new Blob(chunks, { type: capture.mimeType });
          const asset = await registerClip(blob, 'Voice recording', true);
          if (task !== revision) return;
          setVoice(asset);
          status.textContent = 'Voice recording attached. Save the session to keep the placement.';
        } catch (error) {
          if (task === revision) status.textContent = error.message;
        } finally {
          if (task === revision) {
            pending = false;
            refresh();
          }
        }
      };
      capture.start(1000);
      timeout = setTimeout(() => {
        if (capture.state === 'recording') capture.stop();
      }, (MAX_CLIP_SECONDS - 1) * 1000);
      status.textContent = 'Recording voice…';
    } catch {
      if (task !== revision) return;
      stopTracks();
      recorder = null;
      status.textContent = 'Microphone access was unavailable. You can import a voice clip.';
    } finally {
      if (task === revision) {
        pending = false;
        waitingForMic = false;
        refresh();
      }
    }
  });

  finish.addEventListener('click', () => { if (recorder?.state === 'recording') recorder.stop(); });
  voicePanel.addEventListener('close', () => {
    if (recorder?.state === 'recording') recorder.stop();
    if (waitingForMic) {
      cancel();
      status.textContent = '';
    }
  });
  remove.addEventListener('click', () => setVoice(null));
  download.addEventListener('click', async () => {
    try {
      const file = await getClip(voice.id);
      if (!file) throw Error('The voice file is unavailable on this device.');
      const original = /\.(wav|mp3|m4a|aac|ogg|flac|webm)$/i.exec(voice.name)?.[1].toLowerCase();
      const extension = original ?? (/mp4|m4a|aac/.test(file.type) ? 'm4a' : /mpeg/.test(file.type) ? 'mp3'
        : /webm/.test(file.type) ? 'webm' : /ogg/.test(file.type) ? 'ogg' : /flac/.test(file.type) ? 'flac' : 'wav');
      downloadFile(file, voice.name.replace(/\.[a-z0-9]+$/i, ''), extension);
    } catch (error) { status.textContent = error.message; }
  });
  $('#ambient-file').addEventListener('change', event => { void importFile(event, 'ambience'); });
  $('#voice-file').addEventListener('change', event => { void importFile(event, 'voice'); });
  fields.background.addEventListener('change', refresh);
  window.addEventListener('pagehide', cancel);

  function values() {
    if (pending || recorder) throw Error('Finish preparing your audio before continuing.');
    return {
      ambience: fields.background.value === 'file' ? ambience : undefined,
      voice: voice ? {
        asset: voice, start: fields.voiceStart.valueAsNumber, trimStart: fields.voiceFrom.valueAsNumber,
        trimEnd: fields.voiceTo.valueAsNumber, repeats: fields.voiceRepeats.valueAsNumber,
        gap: fields.voiceGap.valueAsNumber, duck: fields.voiceDuck.checked,
      } : undefined,
      script: fields.script.value,
    };
  }

  return { open, cancel, values, refresh };
}
