import { deleteClip, getClip, MAX_CLIP_BYTES, putClip } from './audio-assets.mjs';
import { deleteSession, deleteTone, loadSessions, loadTones, MAX_SAVED, saveSession, saveTone, validateSession, validToneFrequency } from './sessions.mjs';
import { downloadFile } from './wav.mjs';

const FORMAT = 'frequent-zs-backup';
const MAX_BACKUP_BYTES = 50 * 1024 * 1024;
const assetsFor = session => [session.ambience, session.voice?.asset].filter(Boolean);

function encode(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(Error('Could not read an audio clip for backup.'));
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.readAsDataURL(file);
  });
}

async function exportBackup(storage) {
  const sessions = loadSessions(storage).map(entry => entry.session);
  const tones = loadTones(storage).map(({ name, left, right }) => ({ name, left, right }));
  const ids = new Set(sessions.flatMap(session => assetsFor(session).map(clip => clip.id)));
  const assets = [];
  let bytes = 0;
  for (const id of ids) {
    const audio = await getClip(id);
    if (!audio) throw Error('A clip is missing. Open the session and reattach the clip before backing it up.');
    bytes += 4 * Math.ceil(audio.size / 3);
    if (bytes > MAX_BACKUP_BYTES - 1024 * 1024) throw Error('This backup exceeds 50 MB. Export sessions and voice clips individually.');
    assets.push({ id, type: audio.type, data: await encode(audio) });
  }
  const backup = new Blob([JSON.stringify({ format: FORMAT, version: 1, sessions, tones, assets })], { type: 'application/json' });
  if (backup.size > MAX_BACKUP_BYTES) throw Error('This backup exceeds 50 MB.');
  downloadFile(backup, 'frequent-zs-backup', 'json');
}

function validateBackup(text) {
  let input;
  try { input = JSON.parse(text); } catch { throw Error('Choose a valid FrequentZs backup.'); }
  if (input?.format !== FORMAT || input.version !== 1
    || !Array.isArray(input.sessions) || input.sessions.length > MAX_SAVED
    || !Array.isArray(input.tones) || !Array.isArray(input.assets) || input.assets.length > MAX_SAVED * 2) {
    throw Error('Choose a supported FrequentZs backup.');
  }
  const sessions = input.sessions.map(validateSession);
  const tones = input.tones.map(tone => {
    const name = typeof tone?.name === 'string' ? tone.name.trim() : '';
    if (!name || name.length > 60 || ![tone.left, tone.right].every(validToneFrequency)) {
      throw Error('The backup contains an invalid saved tone.');
    }
    return { name, left: tone.left, right: tone.right };
  });
  const assets = new Map();
  for (const asset of input.assets) {
    if (typeof asset?.id !== 'string' || typeof asset.data !== 'string' || assets.has(asset.id)
      || asset.data.length > 4 * Math.ceil(MAX_CLIP_BYTES / 3)) throw Error('The backup contains an invalid audio clip.');
    assets.set(asset.id, asset);
  }
  for (const session of sessions) {
    if (assetsFor(session).some(clip => !assets.has(clip.id))) throw Error('An audio clip is missing from the backup.');
  }
  return { sessions, tones, assets };
}

async function restoreBackup(storage, text) {
  const { sessions, tones, assets } = validateBackup(text);
  if (sessions.length + loadSessions(storage).length > MAX_SAVED) {
    throw Error('There is room for up to 100 saved sessions. Remove some sessions before restoring this backup.');
  }
  const existingToneNames = new Set(loadTones(storage).map(tone => tone.id));
  const clips = new Map();
  const restoredSessions = [];
  const restoredTones = [];
  try {
    for (const session of sessions) {
      for (const clip of assetsFor(session)) {
        if (clips.has(clip.id)) continue;
        const entry = assets.get(clip.id);
        const decoded = Uint8Array.from(atob(entry.data), character => character.charCodeAt(0));
        if (!decoded.length || decoded.length > MAX_CLIP_BYTES) throw Error('An audio clip in the backup has an invalid size.');
        const mime = typeof entry.type === 'string' ? entry.type.split(';')[0].trim() : '';
        const type = /^audio\/[a-z0-9.+-]+$/i.test(mime) ? mime : '';
        const id = crypto.randomUUID();
        await putClip(id, new Blob([decoded], { type }));
        clips.set(clip.id, id);
      }
      const copy = {
        ...session,
        ...(session.ambience ? { ambience: { ...session.ambience, id: clips.get(session.ambience.id) } } : {}),
        ...(session.voice ? { voice: {
          ...session.voice, asset: { ...session.voice.asset, id: clips.get(session.voice.asset.id) },
        } } : {}),
      };
      const id = crypto.randomUUID();
      saveSession(storage, id, copy);
      restoredSessions.push(id);
    }
    for (const tone of tones) {
      if (existingToneNames.has(tone.name.toLowerCase())) continue;
      const id = saveTone(storage, tone);
      existingToneNames.add(id);
      restoredTones.push(id);
    }
  } catch (error) {
    for (const id of restoredSessions) deleteSession(storage, id);
    for (const id of restoredTones) deleteTone(storage, id);
    await Promise.allSettled(Array.from(clips.values(), deleteClip));
    throw error;
  }
  return { sessions: restoredSessions.length, tones: restoredTones.length };
}

export function setupBackup(onRestore) {
  const exportButton = document.querySelector('#export-backup');
  const input = document.querySelector('#import-backup');
  const status = document.querySelector('#backup-status');

  async function work(action) {
    exportButton.disabled = input.disabled = true;
    try { await action(); }
    catch (error) { status.textContent = error.message; }
    finally { exportButton.disabled = input.disabled = false; }
  }

  exportButton.addEventListener('click', () => void work(async () => {
    status.textContent = 'Preparing backup…';
    await exportBackup(window.localStorage);
    status.textContent = 'Backup downloaded.';
  }));
  input.addEventListener('change', () => {
    const [file] = input.files;
    input.value = '';
    if (!file) return;
    void work(async () => {
      if (file.size > MAX_BACKUP_BYTES) throw Error('Choose a backup up to 50 MB.');
      status.textContent = 'Restoring backup…';
      const result = await restoreBackup(window.localStorage, await file.text());
      onRestore();
      status.textContent = 'Restored sessions: ' + result.sessions + '. Added saved tones: ' + result.tones + '.';
    });
  });
}
