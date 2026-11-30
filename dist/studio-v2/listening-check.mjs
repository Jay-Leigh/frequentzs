import { openDialog } from './dialogs.mjs';

const KEY = 'frequent-zs:listening-confirmed:v1';
const DAY_MS = 24 * 60 * 60 * 1000;

export function confirmationIsCurrent(time, now = Date.now()) {
  return Number.isSafeInteger(time) && time > 0 && time <= now && now - time < DAY_MS;
}

export function setupListeningCheck(dialog) {
  let confirmedHere = 0;
  const locked = new Set();

  dialog.addEventListener('cancel', event => event.preventDefault());
  dialog.addEventListener('keydown', event => {
    if (event.key === 'Escape') event.preventDefault();
  });
  dialog.addEventListener('close', () => {
    if (locked.size) requireConfirmation();
  });
  dialog.querySelector('form').addEventListener('submit', event => {
    event.preventDefault();
    confirmedHere = Date.now();
    try { localStorage.setItem(KEY, String(confirmedHere)); } catch { /* Keep confirmation in this tab. */ }
    unlockApp();
    dialog.close();
  });

  function unlockApp() {
    for (const element of locked) element.inert = false;
    locked.clear();
  }

  function requireConfirmation() {
    const now = Date.now();
    if (confirmationIsCurrent(confirmedHere, now)) return true;
    try {
      if (confirmationIsCurrent(Number(localStorage.getItem(KEY)), now)) {
        unlockApp();
        return true;
      }
    } catch { /* The check still works without storage. */ }
    for (const element of dialog.parentElement.children) {
      if (element === dialog || element.inert) continue;
      element.inert = true;
      locked.add(element);
    }
    openDialog(dialog);
    return false;
  }

  return requireConfirmation;
}
