"""Telegram-бот: собирает анкету клиента и сохраняет заявку.

Бот ничего не советует по питанию и не называет калорийность клиенту.
Рекомендации появляются только после проверки диетологом.
"""
import logging
import time

from aiogram import Bot, Dispatcher, F, Router
from aiogram.filters import Command, CommandStart
from aiogram.fsm.context import FSMContext
from aiogram.fsm.state import State, StatesGroup
from aiogram.fsm.storage.memory import MemoryStorage
from aiogram.types import KeyboardButton, Message, ReplyKeyboardMarkup, ReplyKeyboardRemove

from datetime import timedelta

from . import billing, calc, catalog, delivery, faq, services
from .config import settings
from .db import today_local

log = logging.getLogger(__name__)
router = Router()

# --- Тексты (вынесены наверх, чтобы их было легко править или перевести) ---
T_WELCOME = (
    "Здравствуйте! Это сервис здорового питания с доставкой: 5 приёмов пищи в день "
    "с рассчитанной калорийностью.\n\n"
    "Я задам несколько вопросов, затем диетолог изучит ваши данные и свяжется с вами. "
    "Данные нужны только для подбора питания. В любой момент можно написать /cancel."
)
T_HEIGHT = "Ваш рост в сантиметрах? Например: 172"
T_WEIGHT = "Ваш вес в килограммах? Например: 68"
T_AGE = "Сколько вам полных лет?"
T_SEX = "Ваш пол? Он нужен для расчёта."
T_GOAL = "Какая у вас цель?"
T_KCAL = "Знаете ли вы желаемую калорийность в день? Напишите число (например, 1800) или нажмите «Не знаю»."
T_HEALTH = (
    "Есть ли у вас заболевания, пищевая аллергия или непереносимость, беременность или кормление грудью?\n"
    "Если да, заявку внимательно изучит специалист."
)
T_RESTR = "Какие ограничения и предпочтения в питании? Например: не ем рыбу, без молочного. Если нет, напишите «нет»."
T_ADDRESS = "Адрес доставки (город, улица, дом, ориентир)?"
T_CONTACT = "Как удобнее связываться? Отправьте номер телефона кнопкой, напишите его текстом или выберите «Писать в Telegram»."
T_BAD_NUMBER = "Не получилось понять число. Напишите, пожалуйста, ответ цифрами."
T_OUT_OF_RANGE = "Проверьте, пожалуйста, значение: оно выглядит необычным (допустимо от {lo} до {hi})."
T_USE_BUTTONS = "Пожалуйста, выберите ответ кнопкой ниже."
T_THANKS = (
    "Спасибо! Заявка №{id} принята. Диетолог изучит ваши данные и свяжется с вами. "
    "Калорийность и меню мы пришлём только после проверки специалистом."
)
T_SPECIAL = "Ваш случай рассмотрит специалист: он учтёт все особенности перед рекомендациями."
T_OPEN = "Ваша заявка №{id} уже принята и на рассмотрении у диетолога. Мы свяжемся с вами."
T_CANCEL = "Анкета отменена. Чтобы начать заново, напишите /start."
T_IDLE = "Чтобы оставить заявку, напишите /start. Абонемент: /subscription. Меню на день: /menu. Где мой заказ: /order. Продлить: /renew."
T_MEDICAL = ("Это вопрос для диетолога: я не даю советов о здоровье и питании в особых случаях. "
             "Я передал вопрос, диетолог свяжется с вами.")
T_HANDOFF = "Не нашёл готового ответа. Я передал вопрос менеджеру, он свяжется с вами."
T_FAQ_FOOT = "\n\nЕсли ответ не подошёл, напишите «менеджер»."
T_TOO_MANY = "Вы пишете слишком часто. Подождите немного или воспользуйтесь командами: /menu, /order, /subscription."
SMALL_TALK = {"привет", "здравствуйте", "салом", "салом алейкум", "ассалому алайкум", "добрый день", "добрый вечер",
              "спасибо", "рахмат", "ок", "окей", "хорошо", "понятно", "ясно", "да", "нет", "👍"}
HUMAN_WORDS = ("менеджер", "оператор", "человек", "живой", "позовите")
T_APPROVED_WAIT = "Диетолог уже утвердил ваш план. Менеджер оформит абонемент и пришлёт сумму и реквизиты."
T_NO_SUB = "У вас нет действующего абонемента. Чтобы оставить заявку, напишите /start."
T_MENU_NOTE = ("Если в меню есть то, что вам нельзя или вы не едите, не употребляйте это блюдо "
               "и сразу напишите нам: мы заменим.")

SEX_BUTTONS = {"Мужчина": "male", "Женщина": "female"}
GOAL_BUTTONS = {"Похудеть": "lose", "Поддерживать вес": "maintain", "Набрать вес": "gain"}
YES, NO = "Да", "Нет"
DONT_KNOW = "Не знаю"
TELEGRAM_CONTACT = "Писать в Telegram"
SUBMIT, RESTART = "Отправить заявку", "Заполнить заново"


class Form(StatesGroup):
    height = State()
    weight = State()
    age = State()
    sex = State()
    goal = State()
    kcal = State()
    health = State()
    restrictions = State()
    address = State()
    contact = State()
    confirm = State()


def keyboard(*rows: str | list[str]) -> ReplyKeyboardMarkup:
    layout = [[KeyboardButton(text=b) for b in (row if isinstance(row, list) else [row])] for row in rows]
    return ReplyKeyboardMarkup(keyboard=layout, resize_keyboard=True, one_time_keyboard=True)


def summary(data: dict) -> str:
    kcal = data.get("desired_kcal")
    return (
        "Проверьте данные:\n"
        f"Рост: {data['height_cm']:g} см\nВес: {data['weight_kg']:g} кг\nВозраст: {data['age']}\n"
        f"Пол: {calc.SEXES[data['sex']]}\nЦель: {calc.GOALS[data['goal']]}\n"
        f"Желаемая калорийность: {kcal if kcal else 'не указана'}\n"
        f"Здоровье (болезни, аллергия, беременность): {'да' if data['health_flag'] else 'нет'}\n"
        f"Ограничения: {data['restrictions']}\nАдрес: {data['address']}\nСвязь: {data['contact']}"
    )


async def ask_number(message: Message, state: FSMContext, *, key: str, limits: tuple[int, int],
                     next_state: State, next_text: str, next_markup=None, integer: bool = False) -> None:
    value = calc.parse_number(message.text or "")
    if value is None:
        await message.answer(T_BAD_NUMBER)
        return
    lo, hi = limits
    if not lo <= value <= hi:
        await message.answer(T_OUT_OF_RANGE.format(lo=lo, hi=hi))
        return
    await state.update_data(**{key: int(value) if integer else value})
    await state.set_state(next_state)
    await message.answer(next_text, reply_markup=next_markup or ReplyKeyboardRemove())


# --- Команды ---

@router.message(CommandStart())
async def start(message: Message, state: FSMContext) -> None:
    await state.clear()
    existing = services.open_request_for(message.from_user.id)
    if existing:
        await message.answer(T_OPEN.format(id=existing["id"]))
        return
    if billing.client_subscriptions(message.from_user.id, today_local()):
        await send_subscription(message)
        return
    if billing.approved_request_waiting(message.from_user.id):
        await message.answer(T_APPROVED_WAIT)
        return
    if billing.renewal_candidate(message.from_user.id, today_local()):
        await message.answer("Если хотите продлить прежний план без новой анкеты, отправьте /renew. "
                             "Если хотите изменить цель или данные, продолжим с анкеты ниже.")
    await message.answer(T_WELCOME)
    await state.set_state(Form.height)
    await message.answer(T_HEIGHT, reply_markup=ReplyKeyboardRemove())


@router.message(Command("cancel"))
async def cancel(message: Message, state: FSMContext) -> None:
    await state.clear()
    await message.answer(T_CANCEL, reply_markup=ReplyKeyboardRemove())


def short_date(iso: str) -> str:
    return f"{iso[8:]}.{iso[5:7]}"


async def send_subscription(message: Message) -> None:
    subs = billing.client_subscriptions(message.from_user.id, today_local())
    if not subs:
        await message.answer(T_NO_SUB)
        return
    lines = []
    for sub in subs:
        period = f"с {short_date(sub['start_date'])} по {short_date(sub['end_date'])}"
        head = f"Абонемент №{sub['id']}: {sub['tariff_name']}, {sub['kcal']} ккал в день, {period}."
        if sub["status"] == "pending_payment":
            how = settings.payment_instructions or "Менеджер сообщит реквизиты."
            left = sub["price"] - sub["paid"]
            lines.append(f"{head}\nЖдёт оплаты: {left} {settings.currency}".rstrip() + f"\n{how}")
        else:
            lines.append(f"{head}\nСтатус: активен. Меню на день: /menu")
    await message.answer("\n\n".join(lines))


@router.message(Command("subscription"))
async def subscription_cmd(message: Message, state: FSMContext) -> None:
    await state.clear()
    await send_subscription(message)


@router.message(Command("renew"))
async def renew_cmd(message: Message, state: FSMContext, bot: Bot) -> None:
    """Клиент просит продлить абонемент: менеджер оформит продление и пришлёт сумму."""
    await state.clear()
    result = billing.renewal_request(message.from_user.id, today_local())
    status = result["status"]
    if status == "none":
        await message.answer("Продлевать пока нечего: у вас нет оплаченного абонемента. Чтобы начать, напишите /start.")
    elif status == "renewed":
        await message.answer("Продление уже оформлено. Статус: /subscription")
    elif status == "exists":
        await message.answer("Мы уже получили вашу просьбу о продлении. Менеджер скоро свяжется с вами.")
    else:
        await message.answer("Спасибо! Передали менеджеру: он оформит продление и пришлёт сумму и реквизиты.")
        chat_id = settings.admin_chat_id
        if chat_id:
            try:
                await bot.send_message(chat_id, f"Клиент {message.from_user.full_name} просит продлить абонемент "
                                                f"№{result['sub']['id']}. Откройте «Абонементы» в панели.")
            except Exception:  # noqa: BLE001 — уведомление не критично
                log.exception("Не удалось уведомить администратора о продлении")


@router.message(Command("order"))
async def order_cmd(message: Message, state: FSMContext) -> None:
    """Где мой заказ: статус сегодняшней доставки."""
    await state.clear()
    today = today_local()
    rows = [r for r in delivery.today_for_client(message.from_user.id, today.isoformat())]
    if rows:
        await message.answer(delivery.CLIENT_STATUS_TEXT[rows[0]["status"]])
        return
    active = [s for s in billing.client_subscriptions(message.from_user.id, today) if s["status"] == "active"]
    if not active:
        await message.answer(T_NO_SUB)
    elif active[0]["start_date"] > today.isoformat():
        await message.answer(f"Ваш абонемент начнётся {short_date(active[0]['start_date'])}. Первая доставка в этот день.")
    else:
        await message.answer("На сегодня доставки нет. Если вы ждали доставку, напишите нам.")


def format_menu(detail: dict, day) -> str:
    lines = [f"Меню на {day.strftime('%d.%m')} · план {detail['menu']['kcal']} ккал"]
    for no, meal in detail["meals"].items():
        lines.append(f"\n{no}. {meal['title']}")
        for it in meal["items"]:
            qty = "" if it["portions"] == 1 else f" × {it['portions']:g}"
            weight = f", {it['portion_g']} г" if it["portion_g"] else ""
            lines.append(f"• {it['name']}{qty}{weight}")
            if it["composition"]:
                lines.append(f"  Состав: {it['composition']}")
    total = detail["total"]
    lines.append(f"\nИтого: {total['kcal']:.0f} ккал (белки {total['protein']:.0f}, жиры {total['fat']:.0f}, "
                 f"углеводы {total['carbs']:.0f} г)")
    if detail["allergens"]:
        lines.append("Аллергены в меню: " + ", ".join(detail["allergens"]))
    return "\n".join(lines)


@router.message(Command("menu"))
async def menu_cmd(message: Message, state: FSMContext) -> None:
    """Показывает утверждённое диетологом меню на сегодня и завтра по действующему абонементу."""
    await state.clear()
    today = today_local()
    active = [s for s in billing.client_subscriptions(message.from_user.id, today) if s["status"] == "active"]
    if not active:
        await message.answer("Меню доступно после оплаты абонемента. Статус абонемента: /subscription")
        return
    sub = active[0]
    if sub["special_case"]:
        await message.answer("Ваше меню составляет диетолог индивидуально и присылает вам лично. "
                             "Если вопрос срочный, напишите нам.")
        return
    shown = 0
    for day in (today, today + timedelta(days=1)):
        iso = day.isoformat()
        if not sub["start_date"] <= iso <= sub["end_date"]:
            continue
        menu = catalog.menu_get(sub["kcal"], iso)
        if menu is None or menu["status"] != "approved":
            await message.answer(f"Меню на {day.strftime('%d.%m')} ещё готовится. Мы пришлём его, как только диетолог утвердит.")
        else:
            await message.answer(format_menu(catalog.menu_detail(menu["id"]), day))
        shown += 1
    if not shown:
        await message.answer(f"Ваш абонемент начнётся {short_date(sub['start_date'])}. Меню появится ближе к этой дате.")
        return
    extra = [t for t in (f"Ваши ограничения: {calc.meaningful(sub['restrictions'])}" if calc.meaningful(sub["restrictions"]) else "",
                         f"Отметки диетолога: {sub['notes']}" if sub["notes"] else "") if t]
    await message.answer("\n".join(extra + [T_MENU_NOTE]))


# --- Шаги анкеты ---

@router.message(Form.height)
async def got_height(message: Message, state: FSMContext) -> None:
    await ask_number(message, state, key="height_cm", limits=calc.LIMITS["height"],
                     next_state=Form.weight, next_text=T_WEIGHT)


@router.message(Form.weight)
async def got_weight(message: Message, state: FSMContext) -> None:
    await ask_number(message, state, key="weight_kg", limits=calc.LIMITS["weight"],
                     next_state=Form.age, next_text=T_AGE)


@router.message(Form.age)
async def got_age(message: Message, state: FSMContext) -> None:
    await ask_number(message, state, key="age", limits=calc.LIMITS["age"], integer=True,
                     next_state=Form.sex, next_text=T_SEX, next_markup=keyboard(list(SEX_BUTTONS)))


@router.message(Form.sex)
async def got_sex(message: Message, state: FSMContext) -> None:
    if message.text not in SEX_BUTTONS:
        await message.answer(T_USE_BUTTONS, reply_markup=keyboard(list(SEX_BUTTONS)))
        return
    await state.update_data(sex=SEX_BUTTONS[message.text])
    await state.set_state(Form.goal)
    await message.answer(T_GOAL, reply_markup=keyboard(*GOAL_BUTTONS))


@router.message(Form.goal)
async def got_goal(message: Message, state: FSMContext) -> None:
    if message.text not in GOAL_BUTTONS:
        await message.answer(T_USE_BUTTONS, reply_markup=keyboard(*GOAL_BUTTONS))
        return
    await state.update_data(goal=GOAL_BUTTONS[message.text])
    await state.set_state(Form.kcal)
    await message.answer(T_KCAL, reply_markup=keyboard(DONT_KNOW))


@router.message(Form.kcal)
async def got_kcal(message: Message, state: FSMContext) -> None:
    if (message.text or "").strip() == DONT_KNOW:
        await state.update_data(desired_kcal=None)
    else:
        value = calc.parse_number(message.text or "")
        if value is None:
            await message.answer(T_BAD_NUMBER, reply_markup=keyboard(DONT_KNOW))
            return
        # Необычные значения не отклоняем: заявка получит пометку «особый случай»
        await state.update_data(desired_kcal=int(value))
    await state.set_state(Form.health)
    await message.answer(T_HEALTH, reply_markup=keyboard([YES, NO]))


@router.message(Form.health)
async def got_health(message: Message, state: FSMContext) -> None:
    if message.text not in (YES, NO):
        await message.answer(T_USE_BUTTONS, reply_markup=keyboard([YES, NO]))
        return
    await state.update_data(health_flag=message.text == YES)
    await state.set_state(Form.restrictions)
    await message.answer(T_RESTR, reply_markup=ReplyKeyboardRemove())


@router.message(Form.restrictions, F.text)
async def got_restrictions(message: Message, state: FSMContext) -> None:
    await state.update_data(restrictions=message.text.strip()[:500])
    await state.set_state(Form.address)
    await message.answer(T_ADDRESS)


@router.message(Form.address, F.text)
async def got_address(message: Message, state: FSMContext) -> None:
    await state.update_data(address=message.text.strip()[:300])
    await state.set_state(Form.contact)
    markup = ReplyKeyboardMarkup(
        keyboard=[[KeyboardButton(text="Отправить мой номер", request_contact=True)],
                  [KeyboardButton(text=TELEGRAM_CONTACT)]],
        resize_keyboard=True, one_time_keyboard=True)
    await message.answer(T_CONTACT, reply_markup=markup)


async def show_summary(message: Message, state: FSMContext, contact: str) -> None:
    await state.update_data(contact=contact)
    await state.set_state(Form.confirm)
    await message.answer(summary(await state.get_data()), reply_markup=keyboard(SUBMIT, RESTART))


@router.message(Form.contact, F.contact)
async def got_contact_button(message: Message, state: FSMContext) -> None:
    await show_summary(message, state, message.contact.phone_number)


@router.message(Form.contact, F.text)
async def got_contact_text(message: Message, state: FSMContext) -> None:
    text = message.text.strip()
    await show_summary(message, state, "Telegram" if text == TELEGRAM_CONTACT else text[:100])


@router.message(Form.confirm, F.text == RESTART)
async def restart(message: Message, state: FSMContext) -> None:
    await state.clear()
    await state.set_state(Form.height)
    await message.answer(T_HEIGHT, reply_markup=ReplyKeyboardRemove())


@router.message(Form.confirm, F.text == SUBMIT)
async def submit(message: Message, state: FSMContext, bot: Bot) -> None:
    data = await state.get_data()
    user = message.from_user
    request_id = services.create_application(
        telegram_id=user.id, username=user.username, name=user.full_name, data=data)
    await state.clear()
    req = services.get_request(request_id)
    await message.answer(T_THANKS.format(id=request_id), reply_markup=ReplyKeyboardRemove())
    if req["special_case"]:
        await message.answer(T_SPECIAL)
    await notify_dietitian(bot, req)


@router.message(Form.confirm)
async def confirm_other(message: Message) -> None:
    await message.answer(T_USE_BUTTONS, reply_markup=keyboard(SUBMIT, RESTART))


_recent: dict[tuple[str, int], list[float]] = {}


def _allowed(kind: str, user_id: int, limit: int, window: float = 3600.0) -> bool:
    """Не больше `limit` обращений в окне: защита от спама и лишних расходов на ИИ."""
    now = time.monotonic()
    stamps = [t for t in _recent.get((kind, user_id), []) if now - t < window]
    if len(stamps) >= limit:
        _recent[(kind, user_id)] = stamps
        return False
    stamps.append(now)
    _recent[(kind, user_id)] = stamps
    return True


async def hand_off(message: Message, bot: Bot, kind: str) -> None:
    """Сохраняет вопрос в панели и (если заданы чаты) сообщает сотрудникам. Вопрос не теряется при сбое Telegram."""
    user = message.from_user
    name = user.full_name or "Клиент"
    faq.question_add(user.id, name, user.username, message.text or "", kind)
    medical = kind == "medical"
    chat_id = (settings.dietitian_chat_id or settings.admin_chat_id) if medical else \
        (settings.admin_chat_id or settings.dietitian_chat_id)
    if chat_id and _allowed("notify", user.id, 5):
        who = f"{name}" + (f" (@{user.username})" if user.username else f" (id {user.id})")
        head = "⚠️ Вопрос о здоровье" if medical else "Вопрос клиента"
        try:
            await bot.send_message(chat_id, f"{head} от {who}:\n{(message.text or '')[:500]}\n"
                                            "Он также виден в панели, раздел «Вопросы».")
        except Exception:  # noqa: BLE001 — уведомление не критично, вопрос уже сохранён
            log.exception("Не удалось отправить вопрос сотрудникам")


@router.message(F.text)
async def idle(message: Message, bot: Bot) -> None:
    """Любое сообщение вне анкеты: готовый ответ из списка FAQ либо передача сотруднику. Бот сам ничего не советует."""
    text = (message.text or "").strip()
    low = text.lower().strip(" .!?")
    if low in SMALL_TALK or len(low) < 4:
        await message.answer(T_IDLE)
        return
    if not _allowed("question", message.from_user.id, 8):
        await message.answer(T_TOO_MANY)
        return
    if any(word in low for word in HUMAN_WORDS) and not faq.is_medical(low):
        await hand_off(message, bot, "other")
        await message.answer(T_HANDOFF)
        return
    entry, reason = await faq.find_answer(text)
    if reason == "answer":
        await message.answer(entry["answer"] + T_FAQ_FOOT)
    elif reason == "medical":
        await hand_off(message, bot, "medical")
        await message.answer(T_MEDICAL)
    else:
        await hand_off(message, bot, "other")
        await message.answer(T_HANDOFF)


async def notify_dietitian(bot: Bot, req) -> None:
    """Сообщает диетологу о новой заявке (если задан DIETITIAN_CHAT_ID). Ошибка не ломает приём заявки."""
    chat_id = settings.dietitian_chat_id
    if not chat_id:
        return
    mark = "⚠️ ОСОБЫЙ СЛУЧАЙ\n" if req["special_case"] else ""
    text = (f"{mark}Новая заявка №{req['id']}: {req['client_name']}\n"
            f"Цель: {calc.GOALS[req['goal']]}. Черновик по формуле: {req['suggested_kcal']} ккал.\n"
            "Откройте веб-панель, чтобы проверить заявку.")
    try:
        await bot.send_message(chat_id, text)
    except Exception:  # noqa: BLE001 — уведомление не критично
        log.exception("Не удалось отправить уведомление диетологу")


def build_dispatcher() -> Dispatcher:
    dp = Dispatcher(storage=MemoryStorage())  # состояние анкеты хранится в памяти: после перезапуска /start заново
    dp.include_router(router)
    return dp
