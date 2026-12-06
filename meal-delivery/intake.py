"""Анкета клиента: вопросы, проверка ответов, подсказка по калориям, особые случаи.

Здесь нет работы с Telegram и базой — только правила. Поэтому это легко проверять тестами.
"""
import re

import config

GOALS = {
    "lose": "Похудеть",
    "keep": "Поддерживать вес",
    "gain": "Набрать вес",
}
GENDERS = {"f": "Женщина", "m": "Мужчина"}
CONTACTS = ["Telegram", "Звонок", "WhatsApp"]

BTN_YES = "Да / не уверен(а)"
BTN_NO = "Нет"
BTN_DONT_KNOW = "Не знаю"

# Слова, при которых заявка помечается «особый случай» — её должен посмотреть специалист.
# Это страховка: диетолог всё равно проверяет каждую заявку сама.
SPECIAL_WORDS = [
    "аллерг", "непереносим", "диабет", "беремен", "кормл", "лактац", "гастрит",
    "язв", "давлен", "щитовид", "болезн", "заболев", "лекарств", "онколог",
    "почк", "астм", "целиак", "глютен", "сердц", "панкреат", "анорекс", "булим",
    "allergi", "homilador", "diabet", "kasal", "dori",
]

# Порядок вопросов. Вопрос о болезнях может добавить уточнение (health_note).
STEPS = [
    "name", "gender", "age", "height", "weight", "goal", "wanted",
    "health", "health_note", "prefs", "district", "address", "phone", "contact", "confirm",
]

PROMPTS = {
    "name": "Как к вам обращаться?",
    "gender": "Ваш пол? Он нужен для расчёта калорийности.",
    "age": "Сколько вам лет?",
    "height": "Ваш рост в сантиметрах? Например: 168",
    "weight": "Ваш вес в килограммах? Например: 64 или 64,5",
    "goal": "Какая у вас цель?",
    "wanted": ("Если вы уже знаете, сколько калорий в день вам нужно, напишите число "
               "(например 1800). Если не знаете, нажмите «Не знаю»: диетолог подберёт."),
    "health": ("Есть ли у вас болезни, беременность или кормление грудью, пищевая аллергия, "
               "или вы принимаете лекарства? Это важно для безопасности."),
    "health_note": "Коротко напишите, что именно. Диетолог свяжется с вами лично.",
    "prefs": ("Что вы не едите или не любите? Есть ли предпочтения? "
              "Если ничего, напишите «нет»."),
    "district": "В каком районе Ташкента вы живёте?",
    "address": "Напишите адрес доставки: улица, дом, квартира, ориентир.",
    "phone": "Ваш номер телефона? Например: +998 90 123 45 67",
    "contact": "Как вам удобнее, чтобы с вами связались?",
}


def parse_int(text, low, high, what):
    """Целое число в разумных границах. Возвращает (значение, ошибка)."""
    cleaned = text.strip().replace(" ", "")
    if not re.fullmatch(r"\d{1,9}", cleaned):
        return None, f"Напишите {what} числом."
    value = int(cleaned)
    if not low <= value <= high:
        return None, f"Проверьте {what}: ожидается число от {low} до {high}."
    return value, None


def parse_weight(text):
    cleaned = text.strip().replace(",", ".").replace(" ", "")
    if not re.fullmatch(r"\d{2,3}(\.\d)?", cleaned):
        return None, "Напишите вес числом, например: 64 или 64,5"
    value = float(cleaned)
    if not 30 <= value <= 250:
        return None, "Проверьте вес: ожидается число от 30 до 250 кг."
    return value, None


def parse_wanted(text):
    """Желаемые калории. «Не знаю» -> None (это нормально)."""
    cleaned = text.strip().lower()
    if cleaned in ("не знаю", "незнаю", "-", "нет", "bilmayman"):
        return None, None
    return parse_int(text, 800, 5000, "калорийность")


def parse_phone(text):
    """Приводит номер к виду +998XXXXXXXXX. Принимает 9 цифр или полный номер."""
    digits = re.sub(r"\D", "", text)
    if len(digits) == 9:
        digits = "998" + digits
    if len(digits) == 12 and digits.startswith("998"):
        return "+" + digits, None
    return None, "Не получилось распознать номер. Пример: +998 90 123 45 67"


def calorie_hint(gender, age, height_cm, weight_kg, goal):
    """Подсказка по калорийности (формула Миффлина — Сан-Жеора, лёгкая активность).

    Это ТОЛЬКО ориентир для диетолога, а не рекомендация клиенту.
    Возвращает (ккал, пояснение).
    """
    base = 10 * weight_kg + 6.25 * height_cm - 5 * age + (5 if gender == "m" else -161)
    maintain = base * 1.4  # допущение: лёгкая активность
    factor = {"lose": 0.85, "keep": 1.0, "gain": 1.15}.get(goal, 1.0)
    kcal = maintain * factor
    note = f"поддержание ≈ {round(maintain / 50) * 50} ккал"
    if kcal < 1200:
        kcal = 1200
        note += "; результат поднят до безопасного минимума 1200"
    return int(round(kcal / 50) * 50), note


def detect_special(data):
    """Возвращает список причин, почему заявку нужно передать специалисту."""
    reasons = []
    if data.get("health") == "yes":
        reasons.append("клиент отметил болезнь, беременность, аллергию или лекарства")
    age = data.get("age")
    if age is not None and age < 18:
        reasons.append("клиенту меньше 18 лет")
    if age is not None and age > 70:
        reasons.append("клиенту больше 70 лет")
    h, w = data.get("height"), data.get("weight")
    if h and w:
        bmi = w / ((h / 100) ** 2)
        if bmi < 18.5:
            reasons.append(f"низкий индекс массы тела ({bmi:.1f})")
        elif bmi >= 35:
            reasons.append(f"высокий индекс массы тела ({bmi:.1f})")
    wanted = data.get("wanted")
    if wanted is not None and (wanted < 1200 or wanted > 3500):
        reasons.append(f"необычная желаемая калорийность ({wanted})")
    text = " ".join(str(data.get(k, "")) for k in ("health_note", "prefs")).lower()
    found = sorted({w for w in SPECIAL_WORDS if w in text})
    if found:
        reasons.append("в тексте встречаются слова: " + ", ".join(found))
    return reasons


def summary_text(data):
    """Текст для проверки клиентом перед отправкой."""
    wanted = data.get("wanted")
    lines = [
        "Проверьте, пожалуйста, данные:",
        f"• Имя: {data.get('name')}",
        f"• Пол: {GENDERS.get(data.get('gender'), '-')}",
        f"• Возраст: {data.get('age')}",
        f"• Рост: {data.get('height')} см",
        f"• Вес: {data.get('weight')} кг",
        f"• Цель: {GOALS.get(data.get('goal'), '-')}",
        f"• Желаемая калорийность: {wanted if wanted else 'подберёт диетолог'}",
        f"• Особые состояния: {data.get('health_note') or 'нет'}",
        f"• Ограничения и предпочтения: {data.get('prefs')}",
        f"• Район: {data.get('district')}",
        f"• Адрес: {data.get('address')}",
        f"• Телефон: {data.get('phone')}",
        f"• Связь: {data.get('contact')}",
    ]
    return "\n".join(lines)


def week_price_text():
    return f"{config.WEEK_PRICE:,}".replace(",", " ") + " сум"
