"""Telegram-бот: собирает анкету клиента и сохраняет заявку.

Бот ничего не советует по питанию и не называет калорийность клиенту.
Рекомендации появляются только после проверки диетологом.
"""
import logging

from aiogram import Bot, Dispatcher, F, Router
from aiogram.filters import Command, CommandStart
from aiogram.fsm.context import FSMContext
from aiogram.fsm.state import State, StatesGroup
from aiogram.fsm.storage.memory import MemoryStorage
from aiogram.types import KeyboardButton, Message, ReplyKeyboardMarkup, ReplyKeyboardRemove

from . import calc, services
from .config import settings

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
T_IDLE = "Чтобы оставить заявку, напишите /start."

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
    await message.answer(T_WELCOME)
    await state.set_state(Form.height)
    await message.answer(T_HEIGHT, reply_markup=ReplyKeyboardRemove())


@router.message(Command("cancel"))
async def cancel(message: Message, state: FSMContext) -> None:
    await state.clear()
    await message.answer(T_CANCEL, reply_markup=ReplyKeyboardRemove())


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


@router.message(F.text)
async def idle(message: Message) -> None:
    await message.answer(T_IDLE)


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
