// Нижняя шторка (bottom sheet) для фильтров. Закрывается по затемнению, крестику и Esc.
import { html, setHTML } from '../utils.js';
import { icon } from './icons.js';
import { raw } from '../utils.js';

let current = null;

export function openSheet({ title, body, footer, onClose }) {
  closeSheet();
  const root = document.getElementById('sheet-root');
  const wrap = document.createElement('div');
  wrap.className = 'sheet-wrap';
  setHTML(wrap, html`<div class="sheet-backdrop" data-sheet-close></div>
    <div class="sheet" role="dialog" aria-modal="true" aria-label="${title}">
      <div class="sheet-grip" aria-hidden="true"></div>
      <div class="sheet-head"><h2>${title}</h2>
        <button class="icon-btn" data-sheet-close aria-label="Закрыть">${raw(icon('close'))}</button></div>
      <div class="sheet-body"></div>
      <div class="sheet-foot"></div>
    </div>`);
  root.appendChild(wrap);
  const bodyEl = wrap.querySelector('.sheet-body'), footEl = wrap.querySelector('.sheet-foot');
  body(bodyEl); footer(footEl);
  document.body.classList.add('no-scroll');
  requestAnimationFrame(() => wrap.classList.add('is-open'));

  const onKey = (e) => { if (e.key === 'Escape') closeSheet(); };
  wrap.addEventListener('click', (e) => { if (e.target.closest('[data-sheet-close]')) closeSheet(); });
  document.addEventListener('keydown', onKey);
  current = { wrap, onKey, onClose };
  wrap.querySelector('.sheet-head .icon-btn').focus();
  return { bodyEl, footEl, close: closeSheet };
}

export function closeSheet() {
  if (!current) return;
  const { wrap, onKey, onClose } = current;
  current = null;
  document.removeEventListener('keydown', onKey);
  document.body.classList.remove('no-scroll');
  wrap.classList.remove('is-open');
  setTimeout(() => wrap.remove(), 200);
  if (onClose) onClose();
}
