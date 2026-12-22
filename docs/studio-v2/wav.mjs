import { prepareOutputCeiling } from './output-ceiling.mjs';
import { prepareClips } from './audio-assets.mjs';
import { AudioDeck } from './audio-deck.mjs';
import { compilePlayback, normalisePlayback } from './presets.mjs';

export const MAX_WAV_SECONDS = 120;
const SAMPLE_RATE = 48000;
const BYTES_PER_FRAME = 6;
const BLOCK_FRAMES = SAMPLE_RATE * 15;
const PREROLL_FRAMES = Math.round(SAMPLE_RATE * 0.32);
const MAX_DOWNLOAD_BYTES = 64 * 1024 * 1024;

export function exportName(title, extension) {
  const safe = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'frequent-zs';
  return safe + '.' + extension;
}

export function downloadFile(blob, title, extension) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = exportName(title, extension);
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export function wavHeader(frameCount, sampleRate = SAMPLE_RATE) {
  const length = frameCount * BYTES_PER_FRAME;
  const large = length + 36 > 0xFFFFFFFF;
  const header = new ArrayBuffer(large ? 80 : 44);
  const view = new DataView(header);
  const tag = (offset, value) => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
  };
  tag(0, large ? 'RF64' : 'RIFF');
  view.setUint32(4, large ? 0xFFFFFFFF : length + 36, true);
  tag(8, 'WAVE');
  const fmt = large ? 48 : 12;
  if (large) {
    tag(12, 'ds64');
    view.setUint32(16, 28, true);
    view.setBigUint64(20, BigInt(length + 72), true);
    view.setBigUint64(28, BigInt(length), true);
    view.setBigUint64(36, BigInt(frameCount), true);
  }
  tag(fmt, 'fmt ');
  view.setUint32(fmt + 4, 16, true);
  view.setUint16(fmt + 8, 1, true);
  view.setUint16(fmt + 10, 2, true);
  view.setUint32(fmt + 12, sampleRate, true);
  view.setUint32(fmt + 16, sampleRate * BYTES_PER_FRAME, true);
  view.setUint16(fmt + 20, BYTES_PER_FRAME, true);
  view.setUint16(fmt + 22, 24, true);
  tag(fmt + 24, 'data');
  view.setUint32(fmt + 28, large ? 0xFFFFFFFF : length, true);
  return header;
}

export function pcm24(left, right, from, end) {
  const bytes = new Uint8Array((end - from) * BYTES_PER_FRAME);
  let offset = 0;
  function write(sample) {
    const value = Math.max(-8388608, Math.min(8388607, Math.round(sample * 8388608)));
    bytes[offset++] = value;
    bytes[offset++] = value >> 8;
    bytes[offset++] = value >> 16;
  }
  for (let i = from; i < end; i++) {
    write(left[i]);
    write(right[i]);
  }
  return bytes;
}

export async function exportWav(session, from, length, { signal, status }) {
  const config = normalisePlayback({ session, output: 'headphones' });
  if (!config) throw Error('The session could not be prepared for export.');
  const plan = compilePlayback(config);
  if (!Number.isFinite(from) || from < 0 || from >= plan.duration) throw Error('Choose a start within the session.');
  const available = plan.duration - from;
  const seconds = length ?? Math.min(available, MAX_WAV_SECONDS);
  if (!Number.isFinite(seconds) || seconds < Math.min(1, available) || seconds > Math.min(available, MAX_WAV_SECONDS)) {
    throw Error('Choose a WAV length within the remaining session, up to 120 seconds.');
  }
  const frames = Math.floor(seconds * SAMPLE_RATE);
  if (frames < 1) throw Error('Choose a longer WAV excerpt.');
  const end = from + frames / SAMPLE_RATE;
  const excerpt = { ...plan, duration: end, fadeStart: Math.min(plan.fadeStart, end - Math.min(0.2, seconds)) };
  const Offline = globalThis.OfflineAudioContext ?? globalThis.webkitOfflineAudioContext;
  if (!Offline) throw Error('WAV rendering is unavailable in this browser.');

  signal.throwIfAborted();
  status('Rendering the stereo mix…');
  const context = new Offline(2, frames, SAMPLE_RATE);
  const layers = await prepareClips(context, excerpt);
  layers.ceilingReady = await prepareOutputCeiling(context);
  signal.throwIfAborted();
  const deck = new AudioDeck(() => {}, () => {});
  deck.context = context;
  deck.play(config, excerpt, from, layers, 0);
  const buffer = await context.startRendering();
  signal.throwIfAborted();

  const parts = [wavHeader(frames)];
  const left = buffer.getChannelData(0);
  const right = buffer.getChannelData(1);
  for (let start = 0; start < frames; start += SAMPLE_RATE * 2) {
    signal.throwIfAborted();
    parts.push(pcm24(left, right, start, Math.min(frames, start + SAMPLE_RATE * 2)));
    status('Writing WAV · ' + Math.round(Math.min(1, (start + SAMPLE_RATE * 2) / frames) * 100) + '%');
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  signal.throwIfAborted();
  downloadFile(new Blob(parts, { type: 'audio/wav' }), session.name, 'wav');
  status('Stereo 24-bit WAV downloaded.');
}

async function openExportFile(name, bytes) {
  if (typeof window.showSaveFilePicker === 'function') {
    try {
      const handle = await window.showSaveFilePicker({
        suggestedName: exportName(name, 'wav'),
        types: [{ description: 'WAV audio', accept: { 'audio/wav': ['.wav'] } }],
      });
      return { writer: await handle.createWritable() };
    } catch (error) {
      if (error.name !== 'SecurityError') throw error;
    }
  }

  if (bytes > MAX_DOWNLOAD_BYTES) {
    throw Error('This browser can download full WAVs up to 64 MB. Use excerpts here or export the session in desktop Chrome.');
  }
  const chunks = [];
  return {
    writer: {
      async write(chunk) { chunks.push(chunk); },
      async close() {},
      async abort() { chunks.length = 0; },
    },
    getFile: () => new Blob(chunks, { type: 'audio/wav' }),
  };
}

export async function exportFullWav(session, { signal, status }) {
  const config = normalisePlayback({ session, output: 'headphones' });
  if (!config) throw Error('The session could not be prepared for export.');
  const plan = compilePlayback(config);
  const frames = plan.duration * SAMPLE_RATE;
  const header = wavHeader(frames);
  const Offline = globalThis.OfflineAudioContext ?? globalThis.webkitOfflineAudioContext;
  if (!Offline) throw Error('WAV rendering is unavailable in this browser.');
  const file = await openExportFile(session.name, frames * BYTES_PER_FRAME + header.byteLength);
  try {
    signal.throwIfAborted();
    status('Preparing the session mix…');
    const layers = await prepareClips(new Offline(2, 1, SAMPLE_RATE), plan);
    const buffers = new Map();
    await file.writer.write(header);
    for (let cursor = 0; cursor < frames; cursor += BLOCK_FRAMES) {
      signal.throwIfAborted();
      const from = Math.max(0, cursor - PREROLL_FRAMES);
      const end = Math.min(frames, cursor + BLOCK_FRAMES);
      const context = new Offline(2, end - from, SAMPLE_RATE);
      const deck = new AudioDeck(() => {}, () => {});
      deck.context = context;
      deck.buffers = buffers;
      const ceilingReady = await prepareOutputCeiling(context);
      deck.play(config, plan, from / SAMPLE_RATE, { ...layers, ceilingReady }, 0, true, end / SAMPLE_RATE);
      const buffer = await context.startRendering();
      signal.throwIfAborted();
      await file.writer.write(pcm24(buffer.getChannelData(0), buffer.getChannelData(1), cursor - from, end - from));
      status('Writing full WAV · ' + Math.round(end / frames * 100) + '%');
    }
    signal.throwIfAborted();
    await file.writer.close();
    if (file.getFile) return file.getFile();
    status('Full stereo 24-bit WAV saved.');
    return null;
  } catch (error) {
    await file.writer.abort().catch(() => {});
    throw error;
  }
}
