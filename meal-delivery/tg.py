"""Тонкая обёртка над Telegram Bot API. Отправка сообщений и получение новых."""
import requests

import config

API = "https://api.telegram.org/bot{token}/{method}"


def _call(method, payload, timeout=15):
    url = API.format(token=config.BOT_TOKEN, method=method)
    resp = requests.post(url, json=payload, timeout=timeout)
    data = resp.json()
    if not data.get("ok"):
        raise RuntimeError(f"Telegram {method}: {data.get('description')}")
    return data["result"]


def send_message(chat_id, text, keyboard=None):
    """Отправляет сообщение. Возвращает True, если Telegram принял его.

    Без токена (например, при разработке) ничего не отправляет и возвращает False.
    """
    if not config.BOT_TOKEN or not chat_id:
        print(f"[tg:не отправлено] -> {chat_id}: {text[:80]}")
        return False
    payload = {"chat_id": chat_id, "text": text}
    if keyboard is not None:
        payload["reply_markup"] = keyboard
    try:
        _call("sendMessage", payload)
        return True
    except Exception as exc:  # сеть, бот заблокирован клиентом и т.п.
        print(f"[tg:ошибка отправки] {exc}")
        return False


def get_updates(offset, timeout=30):
    return _call(
        "getUpdates",
        {"offset": offset, "timeout": timeout, "allowed_updates": ["message"]},
        timeout=timeout + 10,
    )


# ---------- клавиатуры ----------

def keyboard(rows, one_time=True):
    """rows — список рядов, ряд — список подписей кнопок."""
    return {
        "keyboard": [[{"text": t} for t in row] for row in rows],
        "resize_keyboard": True,
        "one_time_keyboard": one_time,
    }


def contact_keyboard(label):
    return {
        "keyboard": [[{"text": label, "request_contact": True}]],
        "resize_keyboard": True,
        "one_time_keyboard": True,
    }


def remove_keyboard():
    return {"remove_keyboard": True}
