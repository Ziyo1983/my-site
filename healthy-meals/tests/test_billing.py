from datetime import timedelta

import pytest

from app import billing, services
from app.billing import BillingError
from app.db import today_local
from tests.helpers import APPLICATION, approved_request, tariff


def test_tariff_validation_and_levels():
    with pytest.raises(BillingError):
        billing.tariff_save(None, dict(name="x", kcal="100", days="30", price="1"), "a")      # мало ккал
    with pytest.raises(BillingError):
        billing.tariff_save(None, dict(name="x", kcal="1500", days="0", price="1"), "a")
    with pytest.raises(BillingError):
        billing.tariff_save(None, dict(name="", kcal="1500", days="30", price="1"), "a")
    tariff(kcal=1800)
    tariff(kcal=1500)
    inactive = tariff(kcal=2500)
    billing.tariff_save(inactive, dict(name="x", kcal="2500", days="30", price="5", active=""), "a")
    assert billing.kcal_levels() == [1500, 1800]


def test_subscription_requires_approved_request():
    rid = services.create_application(telegram_id=1, username=None, name="A", data=APPLICATION)  # не утверждена
    with pytest.raises(BillingError, match="утверждённой"):
        billing.subscription_create(request_id=rid, tariff_id=tariff(), start=today_local().isoformat(),
                                    price="100", notes="", actor="a")


def test_subscription_dates_snapshot_and_payment_flow():
    rid = approved_request()
    t = tariff(days=30, price=900000)
    start = today_local()
    sub_id = billing.subscription_create(request_id=rid, tariff_id=t, start=start.isoformat(), price="900000",
                                         notes="без рыбы", actor="admin")
    sub = billing.subscription_get(sub_id)
    assert sub["end_date"] == (start + timedelta(days=29)).isoformat()      # 30 дней включительно
    assert sub["status"] == "pending_payment" and sub["paid"] == 0 and sub["notes"] == "без рыбы"
    # менять тариф после оформления нельзя «задним числом»: цена в абонементе — копия
    billing.tariff_save(t, dict(name="Другое", kcal="1600", days="30", price="1", active="1"), "a")
    assert billing.subscription_get(sub_id)["price"] == 900000

    part = billing.payment_add(sub_id, amount="400000", method="Наличные", note="", actor="admin")
    assert part["activated"] is False and billing.subscription_get(sub_id)["status"] == "pending_payment"
    rest = billing.payment_add(sub_id, amount="500000", method="Click", note="", actor="admin")
    assert rest["activated"] is True
    sub = billing.subscription_get(sub_id)
    assert sub["status"] == "active" and sub["paid"] == 900000
    with pytest.raises(BillingError):                                        # активному оплату не добавить
        billing.payment_add(sub_id, amount="1", method="Click", note="", actor="admin")


def test_payment_validation():
    rid = approved_request()
    sub_id = billing.subscription_create(request_id=rid, tariff_id=tariff(), start=today_local().isoformat(),
                                         price="100", notes="", actor="a")
    for bad in ("0", "-5", "abc", ""):
        with pytest.raises(BillingError):
            billing.payment_add(sub_id, amount=bad, method="Наличные", note="", actor="a")
    with pytest.raises(BillingError):
        billing.payment_add(sub_id, amount="100", method="Биткоин", note="", actor="a")
    assert billing.payments_of(sub_id) == []


def test_overlap_blocked_but_renewal_after_end_allowed():
    rid = approved_request()
    t = tariff(days=30)
    start = today_local()
    billing.subscription_create(request_id=rid, tariff_id=t, start=start.isoformat(), price="1", notes="", actor="a")
    with pytest.raises(BillingError, match="уже есть абонемент"):
        billing.subscription_create(request_id=rid, tariff_id=t, start=(start + timedelta(days=10)).isoformat(),
                                    price="1", notes="", actor="a")
    nxt = billing.subscription_create(request_id=rid, tariff_id=t, start=(start + timedelta(days=30)).isoformat(),
                                      price="1", notes="", actor="a")
    assert nxt


def test_cancel_frees_dates_and_needs_reason():
    rid = approved_request()
    t = tariff()
    sub_id = billing.subscription_create(request_id=rid, tariff_id=t, start=today_local().isoformat(), price="1",
                                         notes="", actor="a")
    with pytest.raises(BillingError):
        billing.subscription_cancel(sub_id, "  ", "a")
    billing.subscription_cancel(sub_id, "передумал", "a")
    assert billing.subscription_get(sub_id)["status"] == "cancelled"
    billing.subscription_create(request_id=rid, tariff_id=t, start=today_local().isoformat(), price="1", notes="",
                                actor="a")       # даты освободились
    assert billing.approved_requests_without_subscription() == []


def test_expired_active_subscription_shows_finished():
    rid = approved_request()
    t = tariff(days=5)
    sub_id = billing.subscription_create(request_id=rid, tariff_id=t,
                                         start=(today_local() - timedelta(days=20)).isoformat(), price="1",
                                         notes="", actor="a")
    billing.payment_add(sub_id, amount="1", method="Наличные", note="", actor="a")
    sub = billing.subscription_get(sub_id)
    assert sub["status"] == "active" and billing.effective_status(sub, today_local()) == "finished"
    assert billing.client_subscriptions(1, today_local()) == []


def test_nearest_tariff():
    tariff(kcal=1500, name="a")
    b = tariff(kcal=1800, name="b")
    assert billing.nearest_tariff(1750)["id"] == b
    assert billing.nearest_tariff(None) is None
