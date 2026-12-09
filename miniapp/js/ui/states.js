// Состояния: загрузка (скелетон), ошибка, пустой список.
import { html, raw } from '../utils.js';
import { icon } from './icons.js';

export const skeleton = () => html`<div class="sk" aria-busy="true" aria-label="Загрузка">
  <div class="sk-line sk-w60 sk-h28"></div>
  <div class="sk-line sk-h48 sk-r"></div>
  <div class="sk-row"><div class="sk-card sk-wide"></div><div class="sk-card sk-wide"></div></div>
  <div class="pgrid">${[1, 2, 3, 4].map(() => html`<div class="sk-prod"><div class="sk-img"></div><div class="sk-line sk-w80"></div><div class="sk-line sk-w50"></div></div>`)}</div>
</div>`;

export const errorState = (msg) => html`<div class="state state-error" role="alert">
  <div class="state-ico">${raw(icon('alert'))}</div>
  <h2>Что-то пошло не так</h2>
  <p>${msg || 'Не удалось загрузить данные. Проверьте соединение и попробуйте ещё раз.'}</p>
  <button class="btn btn-primary" data-act="retry">Повторить</button>
</div>`;

export const emptyState = ({ icon: ic = 'box', title, text, action }) => html`<div class="state">
  <div class="state-ico">${raw(icon(ic))}</div>
  <h2>${title}</h2>
  ${text ? html`<p>${text}</p>` : ''}
  ${action ? html`<button class="btn btn-primary" data-act="${action.act}" ${raw(action.href ? `data-href="${action.href}"` : '')}>${action.label}</button>` : ''}
</div>`;
