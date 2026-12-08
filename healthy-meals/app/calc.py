"""Расчёт черновика калорийности и правила «особого случая».

Важно: число из формулы — это только ПРЕДЛОЖЕНИЕ для диетолога, не рекомендация клиенту.
Если есть любой признак особого случая, заявку обрабатывает только специалист.
"""
import re

GOALS = {"lose": "Похудеть", "maintain": "Поддерживать вес", "gain": "Набрать вес"}
SEXES = {"male": "Мужчина", "female": "Женщина"}

# Допустимые значения при вводе в анкете (защита от опечаток)
LIMITS = {"height": (120, 230), "weight": (30, 300), "age": (10, 100)}

ACTIVITY_FACTOR = 1.375            # предположение: лёгкая активность; диетолог уточнит
GOAL_FACTOR = {"lose": 0.85, "maintain": 1.0, "gain": 1.15}

# Слова в тексте ограничений, при которых заявка уходит специалисту
HEALTH_KEYWORDS = (
    "аллерг", "диабет", "беремен", "лактац", "кормл", "гастрит", "язв", "давлен", "гипертон",
    "щитовид", "непереносим", "целиак", "глютен", "почек", "печен", "сердц", "онколог",
    "панкреат", "подагр", "болезн", "заболеван", "анорекс", "булим", "операци",
    "allergiya", "diabet", "homilador", "kasal", "gastrit", "bosim",
)


def parse_number(text: str) -> float | None:
    """Достаёт число из ответа клиента: '175', '175 см', '72,5 кг'."""
    match = re.search(r"\d+(?:[.,]\d+)?", text or "")
    return float(match.group().replace(",", ".")) if match else None


def bmi(height_cm: float, weight_kg: float) -> float:
    return weight_kg / (height_cm / 100) ** 2


def suggest_kcal(sex: str, age: int, height_cm: float, weight_kg: float, goal: str) -> int:
    """Формула Миффлина — Сан Жеора × активность × цель, округление до 50 ккал."""
    base = 10 * weight_kg + 6.25 * height_cm - 5 * age + (5 if sex == "male" else -161)
    kcal = base * ACTIVITY_FACTOR * GOAL_FACTOR[goal]
    return int(round(kcal / 50.0) * 50)


def special_reasons(*, age: int, height_cm: float, weight_kg: float, health_flag: bool,
                    restrictions: str, desired_kcal: int | None) -> list[str]:
    """Причины, по которым заявку нельзя обрабатывать автоматически."""
    reasons: list[str] = []
    if health_flag:
        reasons.append("клиент отметил болезнь, беременность или аллергию")
    if age < 18:
        reasons.append("возраст до 18 лет")
    elif age > 65:
        reasons.append("возраст старше 65 лет")
    index = bmi(height_cm, weight_kg)
    if index < 18.5:
        reasons.append(f"низкий индекс массы тела ({index:.1f})")
    elif index >= 35:
        reasons.append(f"высокий индекс массы тела ({index:.1f})")
    if desired_kcal is not None and not 1200 <= desired_kcal <= 3500:
        reasons.append(f"необычная желаемая калорийность ({desired_kcal} ккал)")
    text = (restrictions or "").lower()
    found = sorted({word for word in HEALTH_KEYWORDS if word in text})
    if found:
        reasons.append("в ограничениях встречаются слова: " + ", ".join(found))
    return reasons


def meaningful(text: str | None) -> str:
    """Пустой текст для ответов вроде «нет», «-»: чтобы не показывать их как настоящие ограничения."""
    value = (text or "").strip()
    return "" if value.lower().strip(" .!-—") in ("", "нет", "нету", "no", "yoq", "yo'q") else value
