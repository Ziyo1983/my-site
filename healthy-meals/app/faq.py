"""Готовые ответы на частые вопросы и вопросы клиентов, которые бот передаёт сотрудникам.

Главное правило: клиенту уходит только текст, который заранее написал сотрудник. ИИ лишь выбирает подходящую запись.
Вопросы о здоровье никогда не получают готового ответа: их получает диетолог.
"""
import asyncio
import logging

from . import ai, calc
from .config import settings
from .db import connect, log_action, now_iso

log = logging.getLogger(__name__)

# К словам об аллергии и болезнях из calc.HEALTH_KEYWORDS добавляем слова о самочувствии и лечении
MEDICAL_WORDS = calc.HEALTH_KEYWORDS + (
    "лекарств", "таблетк", "врач", "анализ", "симптом", "тошнит", "изжог", "аптек", "диагноз", "лечен",
    "медицин", "температур", "отравлен", "самочувств", "аппетит пропал", "тошнота", "воспален", "инсулин",
    "сахар в крови", "холестерин", "диет для", "противопоказ", "родил", "ребёнк", "ребенк",
)


class FaqError(ValueError):
    """Понятная человеку причина ошибки."""


def is_medical(text: str) -> bool:
    low = (text or "").lower()
    return any(word in low for word in MEDICAL_WORDS)


# ---------------------------------------------------------------- записи FAQ

def faq_list(active_only: bool = False):
    sql = "SELECT * FROM faq" + (" WHERE active = 1" if active_only else "") + " ORDER BY active DESC, id"
    with connect() as conn:
        return conn.execute(sql).fetchall()


def faq_get(faq_id: int):
    with connect() as conn:
        return conn.execute("SELECT * FROM faq WHERE id = ?", (faq_id,)).fetchone()


def faq_save(faq_id: int | None, form: dict, actor: str) -> int:
    question = (form.get("question") or "").strip()
    answer = (form.get("answer") or "").strip()
    if not question:
        raise FaqError("Напишите вопрос")
    if not answer:
        raise FaqError("Напишите ответ клиенту")
    if len(answer) > 3000:
        raise FaqError("Ответ слишком длинный (не больше 3000 знаков)")
    keywords = ", ".join(w.strip() for w in (form.get("keywords") or "").replace(";", ",").split(",") if w.strip())
    now = now_iso()
    with connect() as conn:
        if faq_id is None:
            faq_id = conn.execute(
                "INSERT INTO faq (question, keywords, answer, active, updated_by, created_at, updated_at) "
                "VALUES (?, ?, ?, 1, ?, ?, ?)", (question[:200], keywords[:300], answer, actor, now, now)).lastrowid
            log_action(conn, actor, "faq_created", None, f"faq={faq_id}")
        else:
            if conn.execute("SELECT 1 FROM faq WHERE id = ?", (faq_id,)).fetchone() is None:
                raise FaqError("Запись не найдена")
            conn.execute("UPDATE faq SET question=?, keywords=?, answer=?, updated_by=?, updated_at=? WHERE id=?",
                         (question[:200], keywords[:300], answer, actor, now, faq_id))
            log_action(conn, actor, "faq_updated", None, f"faq={faq_id}")
    return faq_id


def faq_set_active(faq_id: int, active: bool, actor: str) -> None:
    with connect() as conn:
        conn.execute("UPDATE faq SET active = ?, updated_by = ?, updated_at = ? WHERE id = ?",
                     (int(active), actor, now_iso(), faq_id))
        log_action(conn, actor, "faq_enabled" if active else "faq_disabled", None, f"faq={faq_id}")


def ensure_defaults() -> int:
    """При первом запуске создаёт ответы о том, как пользоваться ботом. Только факты, которые знает сама система."""
    with connect() as conn:
        if conn.execute("SELECT 1 FROM faq LIMIT 1").fetchone():
            return 0
    items = [
        ("Как оставить заявку?", "заявк, анкет, начать, как заказать, хочу заказать",
         "Напишите боту /start и ответьте на несколько вопросов. Диетолог проверит анкету, утвердит ваш план, "
         "а менеджер пришлёт сумму и реквизиты."),
        ("Где посмотреть меню?", "меню, что на обед, что на завтрак, что на ужин, что привезут",
         "Отправьте боту /menu. Я покажу утверждённое диетологом меню на сегодня и завтра. Если меню ещё готовится, "
         "бот так и напишет."),
        ("Как узнать статус абонемента?", "абонемент, подписк, до какого числа, срок, оплачен",
         "Отправьте боту /subscription: там срок абонемента и статус оплаты."),
        ("Где мой заказ?", "где заказ, где доставка, когда привезут, курьер, статус доставки",
         "Отправьте боту /order: там статус сегодняшней доставки."),
        ("Как продлить абонемент?", "продлить, продление, закончился абонемент, заканчивается",
         "Отправьте боту /renew. Администратор оформит продление и пришлёт сумму и реквизиты."),
        ("Доставка идёт по выходным?", "выходн, суббот, воскресень, каждый день, график доставки",
         "Да, доставка идёт каждый день, включая выходные. Статус сегодняшней доставки: /order."),
    ]
    if settings.payment_instructions:
        items.append(("Как оплатить?", "оплат, реквизит, карта, перевод, как платить, сумма",
                      settings.payment_instructions))
    for question, keywords, answer in items:
        faq_save(None, dict(question=question, keywords=keywords, answer=answer), "system")
    return len(items)


# ---------------------------------------------------------------- поиск ответа

def keyword_match(question: str, entries) -> object | None:
    """Запасной поиск без ИИ: запись с наибольшим числом совпавших ключевых слов."""
    low = (question or "").lower()
    best, best_score = None, 0
    for entry in entries:
        score = sum(1 for k in (entry["keywords"] or "").lower().split(",") if k.strip() and k.strip() in low)
        if score > best_score:
            best, best_score = entry, score
    return best


async def find_answer(question: str) -> tuple[object | None, str]:
    """Возвращает (запись или None, причина): 'answer' | 'medical' | 'none'.

    Вопросы о здоровье отсекаем в коде ещё до ИИ, чтобы они не могли получить готовый ответ ни при каких условиях.
    """
    if is_medical(question):
        return None, "medical"
    entries = faq_list(active_only=True)
    if not entries:
        return None, "none"
    if ai.is_configured():
        try:
            entry_id, medical = await asyncio.to_thread(ai.pick_faq, question, entries)
        except Exception as exc:    # noqa: BLE001 — любой сбой ИИ не должен оставлять клиента без ответа
            log.warning("ИИ недоступен для выбора ответа (%s), ищем по ключевым словам", type(exc).__name__)
        else:
            if medical:
                return None, "medical"
            entry = next((e for e in entries if e["id"] == entry_id), None)
            return (entry, "answer") if entry else (None, "none")
    entry = keyword_match(question, entries)
    return (entry, "answer") if entry else (None, "none")


# ---------------------------------------------------------------- вопросы клиентов сотрудникам

def question_add(telegram_id: int, name: str, username: str | None, text: str, kind: str) -> int:
    with connect() as conn:
        return conn.execute(
            "INSERT INTO client_questions (telegram_id, client_name, username, text, kind, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?)", (telegram_id, name[:100], username, text[:1000], kind, now_iso())).lastrowid


def questions_open():
    with connect() as conn:
        return conn.execute("SELECT * FROM client_questions WHERE status = 'new' "
                            "ORDER BY kind = 'medical' DESC, id").fetchall()


def question_done(question_id: int, actor: str) -> None:
    with connect() as conn:
        conn.execute("UPDATE client_questions SET status='done', handled_by=?, handled_at=? WHERE id=?",
                     (actor, now_iso(), question_id))
        log_action(conn, actor, "question_done", None, f"question={question_id}")
