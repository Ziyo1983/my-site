// Текст заказа для сообщения в Telegram и ссылка на чат с магазином.
import { STORE } from './config.js';
import { money } from './utils.js';

export function orderText(o) {
  const c = o.customer, t = o.totals;
  const lines = [
    `Новый заказ ${o.id} (${STORE.name})`,
    '',
    ...o.items.map((i, n) => `${n + 1}. ${i.title} — ${i.qty} × ${money(i.price)} = ${money(i.qty * i.price)}`),
    '',
    `Товары: ${money(t.subtotal)}`,
    t.fee == null ? 'Стоимость доставки: уточнить' : `Стоимость доставки: ${money(t.fee)}`,
    `Итого: ${money(t.total)}`,
    '',
    `Имя: ${c.name}`,
    `Телефон: ${c.phone}`,
    c.method === 'pickup' ? `Самовывоз: ${c.pickup}` : `Доставка: ${c.city}, ${c.address}`,
  ];
  if (c.comment) lines.push(`Комментарий: ${c.comment}`);
  return lines.join('\n');
}

export const telegramOrderUrl = (o) => `https://t.me/${STORE.contacts.telegram}?text=${encodeURIComponent(orderText(o))}`;
