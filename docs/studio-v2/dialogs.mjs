export function openDialog(dialog) {
  if (dialog.open) return;
  dialog.showModal();
  dialog.scrollTop = 0;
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
