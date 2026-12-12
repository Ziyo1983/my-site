// Линейные иконки (stroke = currentColor). Использование: raw(icon('cart'))
const P = (d, extra = '') => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${d}</svg>`;

const ICONS = {
  home: P('<path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 10v9.5h13V10"/><path d="M10 19.5v-5h4v5"/>'),
  grid: P('<rect x="3.5" y="3.5" width="7" height="7" rx="2"/><rect x="13.5" y="3.5" width="7" height="7" rx="2"/><rect x="3.5" y="13.5" width="7" height="7" rx="2"/><rect x="13.5" y="13.5" width="7" height="7" rx="2"/>'),
  eye: P('<path d="M2.5 12s3.6-6.5 9.5-6.5S21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>'),
  heart: P('<path d="M12 20.5s-7.5-4.6-9.2-9.4C1.7 7.9 3.6 4.5 7 4.5c2 0 3.3 1 5 3 1.7-2 3-3 5-3 3.4 0 5.3 3.4 4.2 6.6-1.7 4.8-9.2 9.4-9.2 9.4z"/>'),
  cart: P('<path d="M3 4h2.4l2.1 11h10.3l2-8H6.3"/><circle cx="9.5" cy="19.5" r="1.4"/><circle cx="17" cy="19.5" r="1.4"/>'),
  user: P('<circle cx="12" cy="8" r="4"/><path d="M4.5 20c.8-4 3.7-6 7.5-6s6.7 2 7.5 6"/>'),
  search: P('<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>'),
  filter: P('<path d="M4 6h16M7 12h10M10 18h4"/>'),
  close: P('<path d="M18 6 6 18M6 6l12 12"/>'),
  plus: P('<path d="M12 5v14M5 12h14"/>'),
  minus: P('<path d="M5 12h14"/>'),
  back: P('<path d="m15 18-6-6 6-6"/>'),
  chevron: P('<path d="m9 6 6 6-6 6"/>'),
  trash: P('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12.5h10L18 7M9 7V4.5h6V7"/>'),
  check: P('<path d="m5 12.5 4.5 4.5L19 7.5"/>'),
  alert: P('<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.6v.1"/>'),
  truck: P('<path d="M2.5 6.5h11v10h-11zM13.5 10h4l3 3v3.5h-7"/><circle cx="7" cy="17.5" r="1.8"/><circle cx="17" cy="17.5" r="1.8"/>'),
  shield: P('<path d="M12 3 4.5 6v5.5c0 4.5 3 8 7.5 9.5 4.5-1.5 7.5-5 7.5-9.5V6z"/><path d="m9 12 2.2 2.2L15.5 10"/>'),
  phone: P('<path d="M6.5 3.5h3l1.5 4-2 1.3a11 11 0 0 0 5.2 5.2l1.3-2 4 1.5v3a2 2 0 0 1-2.2 2A15.5 15.5 0 0 1 4.5 5.7 2 2 0 0 1 6.5 3.5z"/>'),
  instagram: P('<rect x="4" y="4" width="16" height="16" rx="5"/><circle cx="12" cy="12" r="3.6"/><path d="M16.8 7.3h.01"/>'),
  telegram: P('<path d="m21 4-3 15-5.5-4-3 3v-4.5L18 7l-9 6-4.5-1.5z"/>'),
  clock: P('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  pin: P('<path d="M12 21s-6.5-5.7-6.5-11a6.5 6.5 0 0 1 13 0c0 5.3-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>'),
  box: P('<path d="M3.5 7.5 12 3l8.5 4.5v9L12 21l-8.5-4.5z"/><path d="m3.5 7.5 8.5 4.5 8.5-4.5M12 12v9"/>'),
  route: P('<circle cx="6" cy="18" r="2.2"/><circle cx="18" cy="6" r="2.2"/><path d="M8.2 18H15a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h6.8"/>'),
  tag: P('<path d="M3.5 12.2V4.5h7.7l9 9a1.8 1.8 0 0 1 0 2.5l-5.2 5.2a1.8 1.8 0 0 1-2.5 0z"/><circle cx="8" cy="9" r="1.2"/>'),
  spark: P('<path d="M12 3.5 14 10l6.5 2-6.5 2-2 6.5L10 14l-6.5-2L10 10z"/>'),
  sun: P('<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>'),
  // категории
  key: P('<circle cx="8" cy="15" r="4"/><path d="m11 12 8-8M16 7l3 3M14 9l2 2"/>'),
  towel: P('<path d="M4 6.5h14a2 2 0 0 1 2 2V18H6a2 2 0 0 1-2-2z"/><path d="M4 10.5h16M8 6.5v-2M12 6.5v-2"/>'),
  glove: P('<path d="M7 20.5v-6L5 10.5a1.6 1.6 0 0 1 2.8-1.5L9 11V5a1.5 1.5 0 0 1 3 0v4.5V4a1.5 1.5 0 0 1 3 0v6l.5-4a1.5 1.5 0 0 1 3 .500l-.5 8.5-2 2.5v2.5z"/>'),
  holder: P('<rect x="7" y="2.5" width="10" height="15" rx="2.5"/><path d="M12 17.5v2.5M8.5 21h7"/>'),
  charger: P('<path d="M13 2.5 5.5 13.5H11l-1 8 7.5-11H12z"/>'),
  organizer: P('<rect x="3.5" y="6" width="17" height="13" rx="2.5"/><path d="M3.5 11h17M9 11v8M15 11v8M8 6V4h8v2"/>'),
  freshener: P('<path d="M12 3c3.5 3 5.5 5.7 5.5 9a5.5 5.5 0 0 1-11 0C6.5 8.7 8.5 6 12 3z"/><path d="M12 21v-9"/>'),
  care: P('<path d="M12 3.5l1.7 4.3 4.3 1.7-4.3 1.7L12 15.5l-1.7-4.3L6 9.5l4.3-1.7z"/><path d="m18 15 .8 2.2L21 18l-2.2.8L18 21l-.8-2.2L15 18l2.2-.8z"/>'),
  light: P('<path d="M9.5 17.5h5M10 21h4"/><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2V17.5h5v-1.6c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z"/>'),
  gadget: P('<circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"/>'),
};
ICONS.heartFill = ICONS.heart.replace('fill="none"', 'fill="currentColor"');

export const icon = (name) => ICONS[name] || ICONS.box;
