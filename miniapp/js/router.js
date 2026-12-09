// Минимальный hash-роутер со стеком переходов (чтобы кнопка «Назад» знала, есть ли куда возвращаться).
import { parseHash } from './utils.js';

const stack = [];
let onRoute = () => {};

export function startRouter(handler) {
  onRoute = handler;
  stack.push(location.hash || '#/');
  window.addEventListener('hashchange', () => {
    const h = location.hash || '#/';
    let isBack = false;
    if (stack.length > 1 && stack[stack.length - 2] === h) { stack.pop(); isBack = true; } // шаг назад
    else if (stack[stack.length - 1] !== h) stack.push(h);
    onRoute(parseHash(), { back: isBack });
  });
  onRoute(parseHash(), { back: false });
}
export const canGoBack = () => stack.length > 1;
export function back() { if (canGoBack()) history.back(); else location.hash = '#/'; }
export const go = (hash) => { location.hash = hash; };
// Меняет адрес без перехода (для фильтров каталога)
export function replaceQuery(path, qs) {
  const h = '#' + path + (qs ? '?' + qs : '');
  history.replaceState(null, '', h);
  stack[stack.length - 1] = h;
}
