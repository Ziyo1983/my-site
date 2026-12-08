from app import calc


def test_parse_number():
    assert calc.parse_number("175 см") == 175
    assert calc.parse_number("72,5 кг") == 72.5
    assert calc.parse_number("много") is None


def test_suggest_kcal_known_values():
    # Мужчина 30 лет, 180 см, 80 кг: BMR = 800 + 1125 - 150 + 5 = 1780; ×1.375 = 2447 → 2450
    assert calc.suggest_kcal("male", 30, 180, 80, "maintain") == 2450
    # Женщина 30 лет, 165 см, 65 кг: BMR = 650 + 1031.25 - 150 - 161 = 1370.25; ×1.375 ×0.85 = 1601 → 1600
    assert calc.suggest_kcal("female", 30, 165, 65, "lose") == 1600
    assert calc.suggest_kcal("female", 30, 165, 65, "gain") > calc.suggest_kcal("female", 30, 165, 65, "maintain")


def reasons(**over):
    base = dict(age=30, height_cm=175, weight_kg=70, health_flag=False, restrictions="не ем рыбу", desired_kcal=None)
    base.update(over)
    return calc.special_reasons(**base)


def test_regular_client_is_not_special():
    assert reasons() == []


def test_special_triggers():
    assert reasons(health_flag=True)
    assert reasons(age=16)
    assert reasons(age=70)
    assert reasons(weight_kg=45)             # ИМТ < 18.5
    assert reasons(weight_kg=120)            # ИМТ >= 35
    assert reasons(desired_kcal=900)
    assert reasons(desired_kcal=5000)
    assert reasons(restrictions="У меня диабет 2 типа")
    assert reasons(restrictions="Беременна")
    assert reasons(restrictions="аллергия на орехи")


def test_meaningful():
    assert calc.meaningful("нет") == "" and calc.meaningful(" Нет. ") == "" and calc.meaningful("-") == ""
    assert calc.meaningful("не ем рыбу") == "не ем рыбу"
