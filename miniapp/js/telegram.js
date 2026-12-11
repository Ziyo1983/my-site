// Обёртка над Telegram Web Apps SDK. Если SDK нет (обычный браузер) — все методы безопасно ничего не делают.
const WA = window.Telegram && window.Telegram.WebApp;
// В обычном браузере SDK создаёт WebApp без initData — считаем, что мы не в Telegram.
export const inTelegram = !!(WA && WA.initData !== undefined && (WA.initData || WA.platform !== 'unknown'));

const safe = (fn) => { try { return fn(); } catch { return undefined; } };
const atLeast = (v) => !!(WA && safe(() => WA.isVersionAtLeast(v)));

export const tg = {
  inTelegram,
  init() {
    if (!WA) return;
    safe(() => WA.ready());
    safe(() => WA.expand()); // раскрыть на высоту экрана; никаких разрешений не запрашиваем
  },
  // Данные пользователя ТОЛЬКО для показа (initDataUnsafe не подтверждён подписью).
  user() {
    const u = WA && WA.initDataUnsafe && WA.initDataUnsafe.user;
    if (!u) return null;
    const name = [u.first_name, u.last_name].filter(Boolean).join(' ');
    return { id: u.id || 0, name, firstName: u.first_name || '', username: u.username || '', photo: u.photo_url || '', lang: u.language_code || '' };
  },
  colorScheme: () => (WA && WA.colorScheme) || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'),
  onThemeChange(fn) {
    if (WA) safe(() => WA.onEvent('themeChanged', fn));
    else matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', fn);
  },
  // Окрасить шапку и фон Telegram под тему приложения
  paint({ header, bg, bottom }) {
    if (!WA) return;
    if (atLeast('6.1')) { safe(() => WA.setHeaderColor(header)); safe(() => WA.setBackgroundColor(bg)); }
    if (atLeast('7.10') && bottom) safe(() => WA.setBottomBarColor(bottom));
  },
  // Кнопка «Назад» Telegram
  backButton(show, onClick) {
    const bb = WA && WA.BackButton;
    if (!bb || !atLeast('6.1')) return false;
    safe(() => { bb.offClick(tg._bbHandler); });
    tg._bbHandler = onClick;
    if (show) { safe(() => bb.onClick(onClick)); safe(() => bb.show()); } else safe(() => bb.hide());
    return true;
  },
  haptic(kind = 'light') {
    const h = WA && WA.HapticFeedback;
    if (!h || !atLeast('6.1')) return;
    if (kind === 'success' || kind === 'error' || kind === 'warning') safe(() => h.notificationOccurred(kind));
    else if (kind === 'select') safe(() => h.selectionChanged());
    else safe(() => h.impactOccurred(kind));
  },
  // внешние ссылки (Instagram и т.п.): в Telegram открываются через его собственный метод
  openLink(url) { if (WA && atLeast('6.1')) { safe(() => WA.openLink(url)); return true; } return false; },
  openTelegramLink(url) { if (WA && atLeast('6.1')) { safe(() => WA.openTelegramLink(url)); return true; } return false; },
};
