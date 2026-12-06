"""Проверка панели: вход, защита, путь от заявки до оплаты и сообщений клиенту."""
import os
import re
import sys
import tempfile
import unittest
from datetime import timedelta

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import config  # noqa: E402

config.DB_PATH = os.path.join(tempfile.mkdtemp(), "p.db")
config.SECRET_KEY = "test-secret"
config.ADMIN_PASSWORD = "correct horse"
config.ADMIN_CHAT_ID = "999"

import bot  # noqa: E402
import db  # noqa: E402
import panel  # noqa: E402
import tg  # noqa: E402
from tests.test_bot import NORMAL, say, FakeTelegram  # noqa: E402


class PanelTests(unittest.TestCase):
    def setUp(self):
        config.DB_PATH = os.path.join(tempfile.mkdtemp(), "p.db")
        config.SECRET_KEY, config.ADMIN_PASSWORD, config.ADMIN_CHAT_ID = "test-secret", "correct horse", "999"
        db.init_db()
        self.sent = []
        tg.send_message = lambda chat, text, kb=None: self.sent.append((chat, text)) or True
        self.app = panel.create_app()
        self.app.testing = True
        self.c = self.app.test_client()
        fake = FakeTelegram()
        say(fake, 1, "/start")
        for a in NORMAL:
            say(fake, 1, a)

    def login(self):
        self.c.post("/login", data={"password": "correct horse"})

    def csrf(self, path="/"):
        html = self.c.get(path).get_data(as_text=True)
        return re.search(r'name="csrf" value="([0-9a-f]+)"', html).group(1)

    def post(self, path, **data):
        data["csrf"] = self.csrf()
        return self.c.post(path, data=data, follow_redirects=True)

    def test_requires_login(self):
        r = self.c.get("/")
        self.assertEqual(r.status_code, 302)
        self.assertIn("/login", r.headers["Location"])
        self.assertEqual(self.c.get("/client/1").status_code, 302)

    def test_wrong_and_right_password(self):
        r = self.c.post("/login", data={"password": "nope"})
        self.assertIn("Неверный пароль", r.get_data(as_text=True))
        self.assertEqual(self.c.get("/").status_code, 302)
        self.login()
        self.assertEqual(self.c.get("/").status_code, 200)

    def test_login_blocked_after_many_failures(self):
        for _ in range(panel.MAX_LOGIN_FAILS):
            self.c.post("/login", data={"password": "bad"})
        r = self.c.post("/login", data={"password": "correct horse"})
        self.assertIn("Слишком много", r.get_data(as_text=True))

    def test_post_without_csrf_rejected(self):
        self.login()
        r = self.c.post("/request/1/save", data={"approved_kcal": "1800", "status": "new"})
        self.assertEqual(r.status_code, 400)

    def test_list_and_card_show_request(self):
        self.login()
        html = self.c.get("/").get_data(as_text=True)
        self.assertIn("Алия", html)
        self.assertIn("Чиланзарский", html)
        card = self.c.get("/client/1?r=1").get_data(as_text=True)
        self.assertIn("ул. Бунёдкор 5", card)
        self.assertIn("+998901234567", card)
        self.assertIn("Это подсказка", card)

    def test_approve_calories_then_subscription_payment_flow(self):
        self.login()
        r = self.post("/request/1/save", approved_kcal="1800", status="new", note="ok")
        self.assertIn("Сохранено", r.get_data(as_text=True))
        with db.session() as conn:
            req = conn.execute("SELECT * FROM requests WHERE id = 1").fetchone()
        self.assertEqual(req["approved_kcal"], 1800)
        self.assertEqual(req["status"], "approved")  # авто-повышение статуса

        # подготовленный текст клиенту содержит утверждённую калорийность и цену
        card = self.c.get("/client/1?r=1").get_data(as_text=True)
        self.assertIn("1800 ккал", card)
        self.assertIn("600 000", card)

        today = db.today()
        self.post("/client/1/subscription", weeks="4", start_date=today.isoformat(), price="2400000")
        with db.session() as conn:
            sub = conn.execute("SELECT * FROM subscriptions").fetchone()
        self.assertEqual(sub["price"], 2_400_000)
        self.assertEqual(sub["end_date"], (today + timedelta(days=27)).isoformat())
        with db.session() as conn:
            code, _ = db.subscription_status(sub, db.paid_total(conn, sub["id"]))
        self.assertEqual(code, "unpaid")

        self.post("/subscription/1/payment", amount="1000000", method="Click")
        with db.session() as conn:
            code, label = db.subscription_status(sub, db.paid_total(conn, 1))
        self.assertEqual(label, "Оплачен частично")
        self.post("/subscription/1/payment", amount="1400000", method="Payme")
        with db.session() as conn:
            code, _ = db.subscription_status(sub, db.paid_total(conn, 1))
        self.assertEqual(code, "active")

        html = self.c.get("/").get_data(as_text=True)
        self.assertIn("2 400 000 сум", html)  # оплаты за месяц в сводке
        self.assertIn("Алия", self.c.get("/subscriptions").get_data(as_text=True))

    def test_bad_values_rejected(self):
        self.login()
        r = self.post("/request/1/save", approved_kcal="50", status="new", note="")
        self.assertIn("Проверьте", r.get_data(as_text=True))
        r = self.post("/client/1/subscription", weeks="0", start_date="2026-12-10")
        self.assertIn("Проверьте", r.get_data(as_text=True))
        r = self.post("/client/1/subscription", weeks="2", start_date="не дата")
        self.assertIn("дату", r.get_data(as_text=True))
        self.post("/client/1/subscription", weeks="1", start_date=db.today().isoformat(), price="600000")
        r = self.post("/subscription/1/payment", amount="-5", method="Click")
        self.assertIn("сумму", r.get_data(as_text=True))
        with db.session() as conn:
            self.assertEqual(db.paid_total(conn, 1), 0)
        r = self.post("/subscription/1/payment", amount="100", method="Биткоин")
        self.assertIn("способ", r.get_data(as_text=True))
        self.assertEqual(self.post("/request/1/save", approved_kcal="", status="взлом").status_code, 400)

    def test_message_to_client_sent_and_logged(self):
        self.login()
        self.post("/client/1/message", text="Добрый день! Ваш заказ готовится.")
        self.assertIn((1, "Добрый день! Ваш заказ готовится."), self.sent)
        with db.session() as conn:
            m = conn.execute("SELECT * FROM messages WHERE direction = 'out'").fetchone()
        self.assertEqual(m["delivered"], 1)
        self.assertIn("Ваш заказ готовится", self.c.get("/messages").get_data(as_text=True))

    def test_undelivered_message_is_marked(self):
        self.login()
        tg.send_message = lambda *a, **k: False
        self.post("/client/1/message", text="Привет")
        with db.session() as conn:
            m = conn.execute("SELECT * FROM messages WHERE direction = 'out'").fetchone()
        self.assertEqual(m["delivered"], 0)

    def test_renewal_reminder(self):
        self.login()
        start = db.today() - timedelta(days=5)
        self.post("/client/1/subscription", weeks="1", start_date=start.isoformat(), price="600000")
        self.post("/subscription/1/payment", amount="600000", method="Наличные")
        html = self.c.get("/subscriptions").get_data(as_text=True)
        self.assertIn("Напомнить о продлении", html)
        self.post("/subscription/1/remind")
        self.assertTrue(any("продлить" in t for _, t in self.sent))

    def test_delete_payment_returns_to_unpaid(self):
        self.login()
        self.post("/client/1/subscription", weeks="1", start_date=db.today().isoformat(), price="600000")
        self.post("/subscription/1/payment", amount="600000", method="Click")
        self.post("/payment/1/delete")
        with db.session() as conn:
            self.assertEqual(db.paid_total(conn, 1), 0)

    def test_special_request_shows_warning(self):
        fake = FakeTelegram()
        answers = list(NORMAL)
        answers[9:10] = ["Да / не уверен(а)", "беременность 12 недель"]
        say(fake, 2, "/start", "Мадина")
        for a in answers:
            say(fake, 2, a, "Мадина")
        self.login()
        card = self.c.get("/client/2").get_data(as_text=True)
        self.assertIn("Особый случай", card)
        self.assertIn("специалист", card)

    def test_logout(self):
        self.login()
        self.post("/logout")
        self.assertEqual(self.c.get("/").status_code, 302)


if __name__ == "__main__":
    unittest.main()
