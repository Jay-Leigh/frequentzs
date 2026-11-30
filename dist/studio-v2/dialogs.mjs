export function openDialog(dialog) {
  if (dialog.open) return;
  dialog.showModal();
  dialog.scrollTop = 0;
}

export function confirmDelete(title, message) {
  const dialog = document.getElementById('confirm-dialog');
  document.getElementById('confirm-title').textContent = title;
  document.getElementById('confirm-message').textContent = message;
  dialog.returnValue = 'cancel';
  const result = new Promise(resolve => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), { once: true });
  });
  openDialog(dialog);
  return result;
}

export function setupDialogs() {
  for (const control of document.querySelectorAll('[data-dialog]')) {
    control.setAttribute('aria-haspopup', 'dialog');
    control.setAttribute('aria-controls', control.dataset.dialog);
  }

  document.addEventListener('click', event => {
    const trigger = event.target.closest('[data-dialog], [data-close-dialog], [data-file]');
    if (!trigger) return;
    if (trigger.hasAttribute('data-close-dialog')) {
      trigger.closest('dialog').close();
    } else if (trigger.dataset.dialog) {
      openDialog(document.getElementById(trigger.dataset.dialog));
    } else {
      document.getElementById(trigger.dataset.file).click();
    }
  });
}
