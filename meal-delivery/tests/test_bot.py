"""Проверка бота без интернета: «Telegram» подменён списком отправленных сообщений."""
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import config  # noqa: E402

config.DB_PATH = os.path.join(tempfile.mkdtemp(), "test.db")
config.ADMIN_CHAT_ID = "999"

import bot  # noqa: E402
import db  # noqa: E402
import intake  # noqa: E402


class FakeTelegram:
    def __init__(self):
        self.sent = []

    def __call__(self, chat_id, text, keyboard=None):
        self.sent.append((str(chat_id), text))
        return True

    def to(self, chat_id):
        return [t for c, t in self.sent if c == str(chat_id)]


def say(fake, user_id, text, first_name="Алия"):
    bot.handle_update(
        {"message": {"chat": {"id": user_id, "type": "private"},
                     "from": {"id": user_id, "first_name": first_name, "username": "aliya"},
                     "text": text}},
        send=fake,
    )


NORMAL = ["📋 Оставить заявку", "✅ Согласен(на)", "Алия", "Женщина", "29", "168", "64,5",
          "Похудеть", "Не знаю", "Нет", "не ем грибы", "Чиланзарский",
          "ул. Бунёдкор 5, кв 12", "90 123 45 67", "Telegram", "✅ Отправить заявку"]


class BotTests(unittest.TestCase):
    def setUp(self):
        config.DB_PATH = os.path.join(tempfile.mkdtemp(), "t.db")
        db.init_db()
        self.fake = FakeTelegram()

    def run_flow(self, uid, answers):
        say(self.fake, uid, "/start")
        for a in answers:
            say(self.fake, uid, a)

    def test_normal_request_is_saved_and_admin_notified(self):
        self.run_flow(1, NORMAL)
        with db.session() as conn:
            req = conn.execute("SELECT * FROM requests").fetchone()
            client = conn.execute("SELECT * FROM clients").fetchone()
        self.assertEqual(req["status"], "new")
        self.assertEqual(req["special"], 0)
        self.assertEqual(req["district"], "Чиланзарский")
        self.assertEqual(req["weight_kg"], 64.5)
        self.assertIsNone(req["wanted_kcal"])
        self.assertIsNotNone(req["hint_kcal"])
        self.assertEqual(client["phone"], "+998901234567")
        self.assertIsNotNone(client["consent_at"])
        admin = self.fake.to(999)
        self.assertEqual(len(admin), 1)
        self.assertIn("Новая заявка", admin[0])
        self.assertNotIn("ОСОБЫЙ", admin[0])

    def test_health_flag_marks_special_and_skips_menu_promise(self):
        answers = list(NORMAL)
        answers[9:10] = [intake.BTN_YES, "диабет 2 типа"]  # вопрос о здоровье + уточнение
        self.run_flow(2, answers)
        with db.session() as conn:
            req = conn.execute("SELECT * FROM requests").fetchone()
        self.assertEqual(req["status"], "special")
        self.assertEqual(req["special"], 1)
        self.assertIn("диабет", req["special_reason"])
        self.assertIn("ОСОБЫЙ СЛУЧАЙ", self.fake.to(999)[0])
        self.assertTrue(any("лично" in t for t in self.fake.to(2)))

    def test_allergy_word_in_preferences_flags_request(self):
        answers = list(NORMAL)
        answers[10] = "у меня аллергия на орехи"
        self.run_flow(3, answers)
        with db.session() as conn:
            req = conn.execute("SELECT * FROM requests").fetchone()
        self.assertEqual(req["special"], 1)

    def test_bad_input_is_rejected_and_question_repeats(self):
        say(self.fake, 4, "/start")
        for a in NORMAL[:5]:
            say(self.fake, 4, a)           # дошли до вопроса про рост
        before = len(self.fake.to(4))
        say(self.fake, 4, "очень высокий")  # не число
        say(self.fake, 4, "500")            # вне границ
        self.assertEqual(len(self.fake.to(4)), before + 2)
        say(self.fake, 4, "168")            # теперь нормально
        self.assertIn("вес", self.fake.to(4)[-1].lower())

    def test_minor_is_flagged(self):
        answers = list(NORMAL)
        answers[4] = "16"
        self.run_flow(5, answers)
        with db.session() as conn:
            req = conn.execute("SELECT * FROM requests").fetchone()
        self.assertEqual(req["special"], 1)
        self.assertIn("18", req["special_reason"])

    def test_free_text_goes_to_dietitian(self):
        say(self.fake, 6, "/start")
        say(self.fake, 6, "Можно ли без глютена?")
        self.assertTrue(any("без глютена" in t for t in self.fake.to(999)))
        with db.session() as conn:
            self.assertEqual(conn.execute("SELECT COUNT(*) c FROM messages").fetchone()["c"], 1)

    def test_cancel_and_start_with_deep_link(self):
        say(self.fake, 7, "/start insta")
        say(self.fake, 7, "📋 Оставить заявку")
        say(self.fake, 7, "/cancel")
        with db.session() as conn:
            self.assertEqual(db.get_state(conn, 7)[0], "idle")

    def test_second_request_skips_consent(self):
        self.run_flow(8, NORMAL)
        say(self.fake, 8, "📋 Оставить заявку")
        self.assertIn("обращаться", self.fake.to(8)[-1])

    def test_status_text(self):
        self.run_flow(9, NORMAL)
        say(self.fake, 9, "ℹ️ Моя заявка")
        self.assertIn("изучает", self.fake.to(9)[-1])

    def test_ignores_group_chats(self):
        bot.handle_update({"message": {"chat": {"id": 5, "type": "group"},
                                       "from": {"id": 5}, "text": "привет"}}, send=self.fake)
        self.assertEqual(self.fake.sent, [])


class IntakeTests(unittest.TestCase):
    def test_calorie_hint_examples(self):
        # Женщина 29 лет, 168 см, 64,5 кг: поддержание около 1 900 ккал, при похудении меньше
        keep, _ = intake.calorie_hint("f", 29, 168, 64.5, "keep")
        lose, _ = intake.calorie_hint("f", 29, 168, 64.5, "lose")
        gain, _ = intake.calorie_hint("f", 29, 168, 64.5, "gain")
        self.assertTrue(lose < keep < gain)
        self.assertTrue(1700 <= keep <= 2000, keep)

    def test_hint_never_below_minimum(self):
        kcal, note = intake.calorie_hint("f", 60, 150, 40, "lose")
        self.assertEqual(kcal, 1200)
        self.assertIn("1200", note)

    def test_phone_parsing(self):
        self.assertEqual(intake.parse_phone("90 123-45-67")[0], "+998901234567")
        self.assertEqual(intake.parse_phone("+998 (90) 123 45 67")[0], "+998901234567")
        self.assertIsNone(intake.parse_phone("12345")[0])

    def test_wanted_kcal(self):
        self.assertEqual(intake.parse_wanted("1800"), (1800, None))
        self.assertEqual(intake.parse_wanted("Не знаю"), (None, None))
        self.assertIsNotNone(intake.parse_wanted("100")[1])


if __name__ == "__main__":
    unittest.main()
