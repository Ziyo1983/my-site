"""Проверка ИИ-помощника без интернета: модель подменена сценарием."""
import os
import re
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import config  # noqa: E402

config.DB_PATH = os.path.join(tempfile.mkdtemp(), "a.db")
config.SECRET_KEY = "k"
config.ADMIN_PASSWORD = "pw"
config.ADMIN_CHAT_ID = "999"

import assistant  # noqa: E402
import bot  # noqa: E402
import db  # noqa: E402
import panel  # noqa: E402
import tg  # noqa: E402
from tests.test_bot import FakeTelegram, say  # noqa: E402


def answer(reply, needs_human=False, reason="", **extracted):
    return {"reply": reply, "needs_human": needs_human, "reason": reason, "extracted": extracted}


class FakeModel:
    """Отвечает по сценарию и запоминает, что ему отправили."""

    def __init__(self, *answers):
        self.answers = list(answers)
        self.calls = []

    def __call__(self, system, messages, client=None):
        self.calls.append((system, messages))
        if not self.answers:
            raise RuntimeError("модель недоступна")
        return self.answers.pop(0)

    def everything_sent(self):
        return "\n".join(s + "\n" + "\n".join(m["content"] for m in msgs) for s, msgs in self.calls)


class AssistantTests(unittest.TestCase):
    def setUp(self):
        config.DB_PATH = os.path.join(tempfile.mkdtemp(), "a.db")
        config.ADMIN_CHAT_ID = "999"
        db.init_db()
        self.fake = FakeTelegram()
        env = mock.patch.dict(os.environ, {"ANTHROPIC_API_KEY": "test-key"})
        env.start()
        self.addCleanup(env.stop)

    def use_model(self, *answers):
        model = FakeModel(*answers)
        patcher = mock.patch.object(assistant, "call_model", model)
        patcher.start()
        self.addCleanup(patcher.stop)
        return model

    def chat(self, uid, text, name="Алия"):
        say(self.fake, uid, text, name)

    def start_consented(self, uid=1):
        self.chat(uid, "/start")
        with db.session() as conn:
            conn.execute("UPDATE clients SET consent_at = ?", (db.now(),))

    # ---------- ответы на вопросы ----------

    def test_consent_asked_first_then_question_is_answered(self):
        model = self.use_model(answer("Неделя питания — 600 000 сум: 5 приёмов пищи в день."))
        self.chat(1, "/start")
        self.chat(1, "Сколько стоит?")
        self.assertEqual(model.calls, [])  # без согласия ИИ не вызывается
        self.assertIn("согласие", self.fake.to(1)[-1])
        self.chat(1, "✅ Согласен(на)")
        self.assertEqual(len(model.calls), 1)
        self.assertIn("600 000 сум", self.fake.to(1)[-1])
        self.assertIn("600 000 сум", model.calls[0][0])  # факты попали в инструкцию
        with db.session() as conn:
            dirs = [r["direction"] for r in conn.execute("SELECT direction FROM messages ORDER BY id")]
        self.assertEqual(dirs, ["in", "bot"])
        self.assertEqual(self.fake.to(999), [])  # диетолга не беспокоим по обычному вопросу

    def test_unknown_question_goes_to_dietitian(self):
        self.use_model(answer("Уточню у диетолога и вернусь к вам.", True, "вопрос про время доставки"))
        self.start_consented()
        self.chat(1, "Во сколько привозите?")
        self.assertIn("Нужен ваш ответ", self.fake.to(999)[0])
        with db.session() as conn:
            self.assertIn("время доставки", conn.execute("SELECT attention FROM clients").fetchone()[0])

    def test_without_api_key_old_behaviour(self):
        with mock.patch.dict(os.environ, {"ANTHROPIC_API_KEY": ""}):
            self.chat(1, "/start")
            self.chat(1, "Можно без глютена?")
        self.assertIn("глютена", self.fake.to(999)[0])
        self.assertIn("Передано диетологу", self.fake.to(1)[-1])

    # ---------- здоровье и приватность ----------

    def test_health_message_never_reaches_model(self):
        model = self.use_model(answer("Хорошо."), answer("Хорошо."))
        self.start_consented()
        self.chat(1, "У меня диабет, можно вам заказать?")
        self.assertEqual(model.calls, [])
        self.assertIn("диетолог", self.fake.to(1)[-1].lower())
        self.assertIn("здоровье", self.fake.to(999)[0])
        self.chat(1, "А сколько стоит неделя?")  # следующий вопрос — уже в модель, но без истории про здоровье
        self.assertEqual(len(model.calls), 1)
        self.assertNotIn("диабет", model.everything_sent())

    def test_negated_health_answer_is_not_escalated(self):
        model = self.use_model(answer("Отлично, записала.", health="none"))
        self.start_consented()
        self.chat(1, "Нет, болезней и аллергии нет")
        self.assertEqual(len(model.calls), 1)
        with db.session() as conn:
            self.assertEqual(db.get_profile(conn, 1)["health"], "none")

    def test_phone_is_taken_by_program_and_hidden_from_model(self):
        model = self.use_model(answer("Спасибо!"))
        self.start_consented()
        self.chat(1, "Мой номер +998 90 123 45 67, перезвоните")
        sent = model.everything_sent()
        self.assertNotIn("123 45 67", sent)
        self.assertIn("[номер телефона]", sent)
        with db.session() as conn:
            self.assertEqual(db.get_profile(conn, 1)["phone"], "+998901234567")

    # ---------- проверка данных от ИИ ----------

    def test_invented_numbers_are_rejected(self):
        self.use_model(answer("Записала.", name="Алия", age=45, height=168, weight=64.5, gender="f",
                              district="Лондон", goal="lose"))
        self.start_consented()
        self.chat(1, "Я Алия, рост 168, вес 64,5, хочу похудеть")
        with db.session() as conn:
            p = db.get_profile(conn, 1)
        self.assertEqual((p["height"], p["weight"], p["goal"], p["gender"]), (168, 64.5, "lose", "f"))
        self.assertNotIn("age", p)        # 45 клиент не писал
        self.assertNotIn("district", p)   # такого района нет

    def test_model_failure_falls_back_to_dietitian(self):
        self.use_model()  # любой вызов бросит исключение
        self.start_consented()
        self.chat(1, "Привет, сколько стоит?")
        self.assertIn("Передаю", self.fake.to(1)[-1])
        self.assertIn("Нужен ваш ответ", self.fake.to(999)[0])

    def test_daily_limit(self):
        model = self.use_model(*[answer("ok")] * 100)
        self.start_consented()
        with db.session() as conn:
            for _ in range(config.AI_DAILY_LIMIT + 1):
                db.log_message(conn, 1, "in", "спам")
        self.chat(1, "ещё вопрос")
        self.assertEqual(model.calls, [])
        self.assertIn("много сообщений", self.fake.to(999)[0])

    # ---------- анкета из переписки превращается в заявку ----------

    def test_full_profile_becomes_request_with_checklist(self):
        self.use_model(
            answer("Подскажите, как вас зовут и сколько вам лет?"),
            answer("Приятно, Алия! Какой у вас рост, вес и цель?", name="Алия", gender="f", age=29),
            answer("Есть ли болезни, аллергия, беременность или лекарства?",
                   height=168, weight=64.5, goal="lose"),
            answer("Что не едите? Где живёте?", health="none"),
            answer("Адрес и телефон, пожалуйста.", prefs="не ем грибы", district="Чиланзар"),
            answer("Спасибо!", address="ул. Бунёдкор 5, кв 12"),
        )
        self.start_consented()
        for text in ["Хочу заказать питание", "Я Алия, мне 29", "Рост 168, вес 64,5, хочу похудеть",
                     "Нет, болезней нет", "Не ем грибы, живу в Чиланзаре",
                     "ул. Бунёдкор 5, кв 12, телефон 90 123 45 67"]:
            self.chat(1, text)
        with db.session() as conn:
            req = conn.execute("SELECT * FROM requests").fetchone()
            client = conn.execute("SELECT * FROM clients").fetchone()
        self.assertIsNotNone(req)
        self.assertEqual((req["age"], req["height_cm"], req["weight_kg"], req["goal"]),
                         (29, 168, 64.5, "lose"))
        self.assertEqual(req["district"], "Чиланзарский")
        self.assertEqual(req["special"], 0)
        self.assertEqual(client["phone"], "+998901234567")
        self.assertIn("Анкета собрана", self.fake.to(1)[-1])
        notice = self.fake.to(999)[-1]
        self.assertIn("Новая заявка из переписки", notice)
        self.assertIn("ЧЕК-ЛИСТ КЛИЕНТА", notice)
        self.assertIn("[ ] Калорийность утверждена", notice)

    def test_existing_request_is_not_collected_again(self):
        model = self.use_model(answer("Заявка у диетолога."))
        self.start_consented()
        with db.session() as conn:
            conn.execute("INSERT INTO requests (client_id, created_at, status, updated_at) "
                         "VALUES (1, ?, 'new', ?)", (db.now(), db.now()))
        self.chat(1, "Что с моей заявкой?")
        self.assertIn("заново не собирай", model.calls[0][0])

    # ---------- история и сообщения модели ----------

    def test_health_words_negation(self):
        no = ["болезней нет", "нет аллергии", "без аллергии", "Нет, болезней нет, не беременна",
              "Нет, болезней и аллергии нет", "аллергии, болезней нет", "не болею", "сколько стоит?"]
        yes = ["у меня диабет", "аллергия на орехи", "нет диабета, но есть аллергия на мёд",
               "диабет у меня, нет сил", "я беременна", "нет диабета но есть аллергия",
               "кормлю грудью", "аллергия, нет денег", "диабет, нет"]
        for t in no:
            self.assertFalse(assistant.health_hit(t), t)
        for t in yes:
            self.assertTrue(assistant.health_hit(t), t)

    def test_messages_alternate_and_start_with_user(self):
        msgs = assistant.build_messages(
            [("bot", "Привет"), ("in", "а"), ("in", "б"), ("bot", "в"), ("out", "г")], "новое")
        self.assertEqual([m["role"] for m in msgs], ["user", "assistant", "user"])
        self.assertEqual(msgs[0]["content"], "а\nб")


class PanelAiTests(unittest.TestCase):
    def setUp(self):
        config.DB_PATH = os.path.join(tempfile.mkdtemp(), "p.db")
        config.ADMIN_PASSWORD, config.SECRET_KEY, config.ADMIN_CHAT_ID = "pw", "k", "999"
        db.init_db()
        self.sent = []
        tg.send_message = lambda chat, text, kb=None: self.sent.append((chat, text)) or True
        app = panel.create_app()
        app.testing = True
        self.c = app.test_client()
        self.c.post("/login", data={"password": "pw"})
        with db.session() as conn:
            conn.execute("INSERT INTO clients (telegram_id, username, name, created_at, attention) "
                         "VALUES (5, 'x', 'Тест', ?, 'вопрос про доставку')", (db.now(),))

    def token(self):
        html = self.c.get("/").get_data(as_text=True)
        return re.search(r'name="csrf" value="([0-9a-f]+)"', html).group(1)

    def post(self, path, **data):
        return self.c.post(path, data=dict(data, csrf=self.token()), follow_redirects=True)

    def test_checklist_and_attention_shown(self):
        html = self.c.get("/client/1").get_data(as_text=True)
        self.assertIn("Чек-лист клиента", html)
        self.assertIn("Нужен ваш ответ", html)
        self.assertIn("Пока нельзя отправлять питание", html)
        self.assertIn("1</b><span>ждут вашего ответа", self.c.get("/").get_data(as_text=True))

    def test_reply_clears_attention(self):
        self.post("/client/1/message", text="Привозим с 8 до 10")
        with db.session() as conn:
            self.assertFalse(conn.execute("SELECT attention FROM clients").fetchone()[0])

    def test_resolve_button(self):
        self.post("/client/1/resolve")
        with db.session() as conn:
            self.assertFalse(conn.execute("SELECT attention FROM clients").fetchone()[0])

    def test_facts_edit_reset_and_test(self):
        self.assertIn("600 000 сум", self.c.get("/facts").get_data(as_text=True))
        self.post("/facts", facts="Новый текст фактов. " * 10)
        with db.session() as conn:
            self.assertIn("Новый текст", assistant.get_facts(conn))
        self.assertIn("слишком короткий", self.post("/facts", facts="коротко").get_data(as_text=True).lower())
        self.post("/facts/reset")
        with db.session() as conn:
            self.assertIn("600 000 сум", assistant.get_facts(conn))
        # пробный вопрос
        with mock.patch.dict(os.environ, {"ANTHROPIC_API_KEY": ""}):
            self.assertIn("не подключён", self.post("/facts/test", question="сколько?").get_data(as_text=True))
        with mock.patch.dict(os.environ, {"ANTHROPIC_API_KEY": "k"}), \
                mock.patch.object(assistant, "call_model", FakeModel(answer("Неделя стоит 600 000 сум."))):
            html = self.post("/facts/test", question="сколько?").get_data(as_text=True)
        self.assertIn("Неделя стоит 600 000 сум.", html)
        self.assertIn("помощник ответил сам", html)

    def test_checklist_ready_to_send(self):
        with db.session() as conn:
            conn.execute("UPDATE clients SET phone='+998901234567', attention=NULL")
            conn.execute(
                "INSERT INTO requests (client_id, created_at, gender, age, height_cm, weight_kg, goal, "
                "approved_kcal, preferences, district, address, status, updated_at) "
                "VALUES (1, ?, 'f', 29, 168, 64.5, 'lose', 1800, 'нет', 'Чиланзарский', 'ул. 1', 'approved', ?)",
                (db.now(), db.now()))
            conn.execute("INSERT INTO subscriptions (client_id, request_id, weeks, price, start_date, "
                         "end_date, created_at) VALUES (1,1,1,600000,?,?,?)",
                         (db.today().isoformat(), db.today().isoformat(), db.now()))
            conn.execute("INSERT INTO payments (subscription_id, amount, method, paid_at) "
                         "VALUES (1, 600000, 'Click', ?)", (db.now(),))
        html = self.c.get("/client/1").get_data(as_text=True)
        self.assertIn("МОЖНО ОТПРАВЛЯТЬ ПИТАНИЕ", html)


if __name__ == "__main__":
    unittest.main()
