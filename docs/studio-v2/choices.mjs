import { openDialog } from './dialogs.mjs';

const choices = new WeakMap();

function refreshChoice(select) {
  const choice = choices.get(select);
  if (!choice) return;
  const value = select.selectedOptions[0]?.label || 'Choose…';
  if (choice.value.textContent !== value) choice.value.textContent = value;
  choice.button.setAttribute('aria-label', choice.label + ': ' + value);
  choice.button.disabled = select.matches(':disabled') || !select.options.length;
}

export function setChoice(select, value) {
  select.value = value;
  refreshChoice(select);
}

export function setupChoices() {
  const dialog = document.getElementById('choice-dialog');
  const title = document.getElementById('choice-title');
  const options = document.getElementById('choice-options');
  let opener;

  function choose(select, label, button) {
    title.textContent = label;
    const rows = [];
    const groups = new Set();
    let current;
    for (const option of select.options) {
      const group = option.parentElement.closest('optgroup');
      if (option.hidden || group?.hidden) continue;
      if (group && !groups.has(group)) {
        groups.add(group);
        const heading = document.createElement('h3');
        heading.textContent = group.label;
        rows.push(heading);
      }
      const item = document.createElement('button');
      item.type = 'button';
      item.textContent = option.label;
      item.disabled = option.disabled || !!group?.disabled;
      item.setAttribute('aria-pressed', String(option.selected));
      if (option.selected) {
        const mark = document.createElement('span');
        mark.setAttribute('aria-hidden', 'true');
        mark.textContent = '✓';
        item.append(mark);
        if (!item.disabled) current = item;
      }
      item.addEventListener('click', () => {
        const changed = select.selectedIndex !== option.index;
        select.selectedIndex = option.index;
        dialog.close();
        if (changed) {
          select.dispatchEvent(new Event('input', { bubbles: true }));
          select.dispatchEvent(new Event('change', { bubbles: true }));
        }
        refreshChoice(select);
      });
      rows.push(item);
    }
    if (!rows.some(row => row.matches('button'))) return;
    options.replaceChildren(...rows);
    opener = button;
    opener.setAttribute('aria-expanded', 'true');
    openDialog(dialog);
    (current ?? options.querySelector('button:enabled'))?.focus();
  }

  dialog.addEventListener('close', () => {
    opener?.setAttribute('aria-expanded', 'false');
    opener = null;
  });

  dialog.addEventListener('keydown', event => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const buttons = [...options.querySelectorAll('button:enabled')];
    if (!buttons.length) return;
    event.preventDefault();
    const index = buttons.indexOf(document.activeElement);
    if (event.key === 'Home' || index < 0) buttons[0].focus();
    else if (event.key === 'End') buttons.at(-1).focus();
    else buttons[(index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length].focus();
  });

  function enhance(select) {
    if (select.multiple || select.size > 1 || choices.has(select)) return;
    const field = select.parentElement;
    const wrapped = field.matches('label');
    const caption = wrapped ? [...field.childNodes].filter(node => node !== select).map(node => node.textContent).join(' ').trim() : '';
    const label = select.getAttribute('aria-label') || caption || 'Options';
    if (wrapped) {
      const container = document.createElement('div');
      for (const { name, value } of field.attributes) if (name !== 'for') container.setAttribute(name, value);
      field.replaceWith(container);
      container.append(...field.childNodes);
    }
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'choice-trigger';
    button.setAttribute('aria-haspopup', 'dialog');
    button.setAttribute('aria-controls', dialog.id);
    button.setAttribute('aria-expanded', 'false');
    const value = document.createElement('span');
    button.append(value);
    choices.set(select, { button, label, value });
    select.hidden = true;
    select.after(button);
    refreshChoice(select);
    button.addEventListener('click', () => choose(select, label, button));
    select.addEventListener('change', () => refreshChoice(select));
  }

  for (const select of document.querySelectorAll('select')) enhance(select);
  new MutationObserver(records => {
    for (const { target, addedNodes } of records) {
      const select = target.closest?.('select');
      if (select) refreshChoice(select);
      for (const node of addedNodes) {
        if (node.matches?.('select')) enhance(node);
        for (const child of node.querySelectorAll?.('select') ?? []) enhance(child);
      }
    }
  }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'selected'] });
}
