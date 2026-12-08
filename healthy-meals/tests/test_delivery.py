from datetime import timedelta

import pytest

from app import billing, catalog, delivery
from app.db import connect, today_local
from app.delivery import DeliveryError
from tests.helpers import active_subscription, approved_request, dish, full_menu, tariff

DAY = today_local().isoformat()


def setup_client(tg, kcal=1600, **over):
    rid = approved_request(telegram_id=tg, name=f"Клиент{tg}", kcal=str(kcal), **over)
    return active_subscription(rid, name=f"T{kcal}-{tg}", kcal=kcal)


def test_ensure_creates_once_for_paid_active_only():
    paid = setup_client(1)
    rid2 = approved_request(telegram_id=2, name="Не оплатил")
    billing.subscription_create(request_id=rid2, tariff_id=tariff(name="x", kcal=1700), start=DAY, price="1",
                                notes="", actor="a")                      # ждёт оплаты
    assert delivery.ensure(DAY) == 1
    assert delivery.ensure(DAY) == 0                                       # повторный вызов ничего не дублирует
    rows = delivery.list_for(DAY)
    assert [r["subscription_id"] for r in rows] == [paid] and rows[0]["status"] == "planned"


def test_ensure_respects_subscription_dates_and_past_days():
    setup_client(1)                                                        # 30 дней с сегодня
    tomorrow = (today_local() + timedelta(days=1)).isoformat()
    after = (today_local() + timedelta(days=45)).isoformat()
    yesterday = (today_local() - timedelta(days=1)).isoformat()
    assert delivery.ensure(tomorrow) == 1                                  # доставка каждый день, без выходных
    assert delivery.ensure(after) == 0                                     # вне срока абонемента и слишком далеко
    assert delivery.ensure(yesterday) == 0                                 # задним числом не создаём


def test_seven_days_a_week():
    setup_client(1)
    created = sum(delivery.ensure((today_local() + timedelta(days=i)).isoformat()) for i in range(7))
    assert created == 7


def test_kitchen_sheet_aggregates_portions_by_plan():
    setup_client(1, 1600)
    setup_client(2, 1600)
    setup_client(3, 2000)
    full_menu(1600, today_local())
    full_menu(2000, today_local())
    delivery.ensure(DAY)
    sheet = delivery.kitchen_sheet(DAY)
    assert sheet["total"] == 3 and sheet["missing"] == []
    breakfast = sheet["meals"][1]
    by_name = {d["name"]: d for d in breakfast}
    assert len(breakfast) == 2                                             # у каждого плана своё блюдо
    assert by_name[f"Блюдо 1 1600 {DAY}"]["total"] == 2                    # 2 клиента на 1600
    assert by_name[f"Блюдо 1 2000 {DAY}"]["total"] == 1                    # 1 клиент на 2000
    assert by_name[f"Блюдо 1 1600 {DAY}"]["kg"] == 0.4                     # 2 порции × 200 г
    assert by_name[f"Блюдо 1 1600 {DAY}"]["per_plan"] == {1600: 2}


def test_missing_and_draft_menus_are_reported():
    setup_client(1, 1600)
    setup_client(2, 2000)
    full_menu(2000, today_local(), approve=False)                          # черновик
    delivery.ensure(DAY)
    sheet = delivery.kitchen_sheet(DAY)
    assert {m["kcal"]: m["menu_status"] for m in sheet["missing"]} == {1600: None, 2000: "draft"}
    assert all(not any(sheet["meals"].values()) for _ in [0])              # порций из неутверждённых меню нет


def test_special_case_and_skipped_are_not_in_portions():
    setup_client(1, 1600)
    setup_client(2, 1600, health_flag=True)                                # особый случай
    skipped_sub = setup_client(3, 1600)
    full_menu(1600, today_local())
    delivery.ensure(DAY)
    skipped = [r for r in delivery.list_for(DAY) if r["subscription_id"] == skipped_sub][0]
    delivery.set_status(skipped["id"], "skipped", actor="a", role="admin", note="уехал")
    sheet = delivery.kitchen_sheet(DAY)
    assert sheet["total"] == 2 and sheet["skipped"] == 1
    assert [r["client_name"] for r in sheet["special"]] == ["Клиент2"]
    assert all(d["total"] == 1 for d in sheet["meals"][1])                 # готовим на 1 обычного клиента
    person = {p["name"]: p for p in sheet["people"]}
    assert person["Клиент2"]["attention"] and person["Клиент2"]["special"]


def test_notes_and_restrictions_flagged_for_kitchen():
    setup_client(1, 1600, restrictions="не ем рыбу")
    setup_client(2, 1600, restrictions="нет")
    delivery.ensure(DAY)
    people = {p["name"]: p for p in delivery.kitchen_sheet(DAY)["people"]}
    assert people["Клиент1"]["attention"] and people["Клиент1"]["restrictions"] == "не ем рыбу"
    assert not people["Клиент2"]["attention"]                              # «нет» не считается ограничением


def get_delivery():
    delivery.ensure(DAY)
    return delivery.list_for(DAY)[0]["id"]


def test_status_flow_roles_and_notifications():
    setup_client(1)
    did = get_delivery()
    with pytest.raises(DeliveryError, match="нельзя ставить"):
        delivery.set_status(did, "ready", actor="c", role="courier")       # курьер не собирает
    with pytest.raises(DeliveryError, match="нельзя перейти"):
        delivery.set_status(did, "delivered", actor="c", role="courier")   # нельзя через этап «в пути»
    assert delivery.set_status(did, "ready", actor="k", role="kitchen")["text"] is None   # о «собрана» не пишем
    with pytest.raises(DeliveryError, match="нельзя ставить"):
        delivery.set_status(did, "on_way", actor="k", role="kitchen")      # кухня не возит
    way = delivery.set_status(did, "on_way", actor="c", role="courier")
    assert "выехал" in way["text"] and way["telegram_id"] == 1
    done = delivery.set_status(did, "delivered", actor="c", role="courier")
    assert "доставлен" in done["text"]
    row = delivery.get(did)
    assert row["status"] == "delivered" and row["delivered_at"] and row["updated_by"] == "c"
    with pytest.raises(DeliveryError):
        delivery.set_status(did, "problem", actor="c", role="courier", note="x")   # доставленное не меняется


def test_problem_and_skip_need_reason():
    setup_client(1)
    did = get_delivery()
    with pytest.raises(DeliveryError, match="причину"):
        delivery.set_status(did, "problem", actor="c", role="courier")
    assert "задержка" in delivery.set_status(did, "problem", actor="c", role="courier", note="пробка")["text"]
    assert delivery.get(did)["note"] == "пробка"
    delivery.set_status(did, "on_way", actor="c", role="courier")           # из проблемы можно вернуться в работу


def test_mark_all_ready_only_planned_and_only_kitchen_roles():
    setup_client(1)
    setup_client(2)
    ids = [r["id"] for r in (delivery.ensure(DAY) and delivery.list_for(DAY))]
    delivery.set_status(ids[0], "skipped", actor="a", role="admin", note="x")
    with pytest.raises(DeliveryError):
        delivery.mark_all_ready(DAY, actor="c", role="courier")
    assert delivery.mark_all_ready(DAY, actor="k", role="kitchen") == 1
    assert delivery.get(ids[0])["status"] == "skipped"                      # пропущенное не трогаем


def test_cancel_subscription_skips_planned_deliveries_only():
    sub = setup_client(1)
    delivery.ensure(DAY)
    tomorrow = (today_local() + timedelta(days=1)).isoformat()
    delivery.ensure(tomorrow)
    today_row = delivery.list_for(DAY)[0]
    delivery.set_status(today_row["id"], "ready", actor="k", role="kitchen")   # сегодня уже собрана
    billing.subscription_cancel(sub, "переезд", "adm")
    statuses = {r["delivery_date"]: r["status"] for r in delivery.history(sub)}
    assert statuses[DAY] == "ready" and statuses[tomorrow] == "skipped"
    assert delivery.ensure((today_local() + timedelta(days=2)).isoformat()) == 0   # новых не создаётся


def test_history_and_client_view():
    sub = setup_client(1)
    did = get_delivery()
    assert len(delivery.history(sub)) == 1
    assert delivery.today_for_client(1, DAY)[0]["id"] == did
    assert delivery.today_for_client(999, DAY) == []
