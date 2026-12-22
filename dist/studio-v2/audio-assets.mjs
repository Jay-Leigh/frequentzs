import { natureAsset, soundRoutes, stitchNatureLoop } from './nature.mjs';
import { MAX_CLIP_SECONDS } from './sessions.mjs';

const DATABASE = 'frequent-zs-audio';
const STORE = 'clips';
export const MAX_CLIP_BYTES = 24 * 1024 * 1024;
let database;

function openDatabase() {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => {
      const connection = request.result;
      connection.onversionchange = () => {
        connection.close();
        database = null;
      };
      resolve(connection);
    };
    request.onerror = () => reject(Error('Local audio storage is unavailable.'));
  }).catch(error => {
    database = null;
    throw error;
  });
  return database;
}

async function access(mode, action) {
  const connection = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = connection.transaction(STORE, mode);
    const request = action(transaction.objectStore(STORE));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(Error('Could not access this device’s audio storage.'));
    transaction.onerror = () => reject(Error('Could not access this device’s audio storage.'));
  });
}

export const getClip = id => access('readonly', store => store.get(id));
export const putClip = (id, audio) => access('readwrite', store => store.put(audio, id));
export const deleteClip = id => access('readwrite', store => store.delete(id));

async function mediaDuration(file) {
  const element = document.createElement('audio');
  const url = URL.createObjectURL(file);
  try {
    return await new Promise((resolve, reject) => {
      let timer = 0;
      const finish = callback => {
        clearTimeout(timer);
        callback();
      };
      element.onloadedmetadata = () => finish(() => resolve(element.duration));
      element.onerror = () => finish(() => reject(Error('This browser could not read that audio format.')));
      timer = setTimeout(() => finish(() => reject(Error('The audio file took too long to open.'))), 9000);
      element.preload = 'metadata';
      element.src = url;
    });
  } finally {
    element.removeAttribute('src');
    element.load();
    URL.revokeObjectURL(url);
  }
}

export async function registerClip(file, filename, recorded = false) {
  if (!file.size || file.size > MAX_CLIP_BYTES) throw Error('Choose an audio file smaller than 24 MB.');
  if (!recorded) {
    const duration = await mediaDuration(file);
    if (duration > MAX_CLIP_SECONDS || !Number.isFinite(duration)) throw Error('Choose an audio clip up to 3 minutes long.');
  }
  const Decoder = globalThis.OfflineAudioContext ?? globalThis.webkitOfflineAudioContext;
  let buffer;
  try { buffer = await new Decoder(1, 1, 44100).decodeAudioData(await file.arrayBuffer()); }
  catch { throw Error('This browser could not decode that audio file.'); }
  if (buffer.duration > MAX_CLIP_SECONDS || buffer.numberOfChannels > 2) {
    throw Error('Choose mono or stereo audio up to 3 minutes long.');
  }
  const entry = { id: crypto.randomUUID(), name: filename.slice(0, 100), duration: buffer.duration };
  await putClip(entry.id, file);
  return entry;
}

export async function prepareNatureClip(context, asset, buffers) {
  if (!asset || buffers.has(asset)) return;
  const response = await fetch(asset);
  if (!response.ok) throw Error('A nature sound could not be loaded.');
  const buffer = await context.decodeAudioData(await response.arrayBuffer());
  buffers.set(asset, stitchNatureLoop(context, buffer));
}

async function decodeClip(context, clip) {
  const file = await getClip(clip.id);
  if (!file) throw Error('Audio clip “' + clip.name + '” is missing on this device. Reattach it in the editor.');
  let buffer;
  try { buffer = await context.decodeAudioData(await file.arrayBuffer()); }
  catch { throw Error('Audio clip “' + clip.name + '” could not be decoded.'); }
  if (buffer.duration > MAX_CLIP_SECONDS + 0.001 || buffer.numberOfChannels > 2) {
    throw Error('Audio clip “' + clip.name + '” exceeds the supported duration or channel count.');
  }
  return buffer;
}

export async function prepareAmbience(context, clip) {
  return softenLoop(context, await decodeClip(context, clip));
}

export async function prepareClips(context, plan) {
  const nature = new Map();
  const assets = new Set([
    ...soundRoutes(plan, 'tone').map(route => natureAsset(route.id, true)),
    ...soundRoutes(plan, 'background').map(route => natureAsset(route.id)),
  ]);
  const [ambience, voice] = await Promise.all([
    plan.background === 'file' && plan.ambience ? prepareAmbience(context, plan.ambience) : null,
    plan.voice ? decodeClip(context, plan.voice.asset) : null,
    ...Array.from(assets, asset => prepareNatureClip(context, asset, nature)),
  ]);
  return { ambience, voice, nature };
}

function softenLoop(context, source) {
  const overlap = Math.min(Math.round(source.sampleRate * 0.04), Math.floor(source.length / 4));
  if (overlap < 2) return source;
  const length = source.length - overlap;
  const loop = context.createBuffer(source.numberOfChannels, length, source.sampleRate);
  for (let channel = 0; channel < source.numberOfChannels; channel++) {
    const input = source.getChannelData(channel);
    const output = loop.getChannelData(channel);
    output.set(input.subarray(overlap));
    for (let frame = 0; frame < overlap; frame++) {
      const x = frame / (overlap - 1);
      const index = length - overlap + frame;
      output[index] = output[index] * (1 - x) + input[frame] * x;
    }
  }
  return loop;
}
