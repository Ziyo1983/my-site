import pytest

from app import catalog
from app.catalog import CatalogError
from app.db import today_local
from tests.helpers import dish, full_menu


def test_dish_validation():
    base = dict(name="Суп", kcal="250", meals=["3"])
    with pytest.raises(CatalogError):
        catalog.dish_save(None, dict(base, name=" "), "d")
    with pytest.raises(CatalogError):
        catalog.dish_save(None, dict(base, kcal="abc"), "d")
    with pytest.raises(CatalogError):
        catalog.dish_save(None, dict(base, kcal="99999"), "d")
    with pytest.raises(CatalogError):
        catalog.dish_save(None, dict(base, meals=[]), "d")          # хотя бы один приём
    with pytest.raises(CatalogError):
        catalog.dish_save(None, dict(base, protein="-5"), "d")
    dish_id, reverted = catalog.dish_save(None, dict(base, protein="12,5"), "d")
    assert catalog.dish_get(dish_id)["protein"] == 12.5 and reverted == 0


def test_dish_filter_by_meal_and_archive():
    a = dish("Каша", meals=(1, 2))
    dish("Стейк", meals=(5,))
    assert [d["name"] for d in catalog.dish_list(1)] == ["Каша"]
    catalog.dish_set_active(a, False, "d")
    assert catalog.dish_list(1, include_inactive=False) == []
    assert len(catalog.dish_list(1)) == 1


def test_menu_totals_and_five_meals_required():
    day = today_local().isoformat()
    menu_id = catalog.menu_create(1600, day, "d")
    with pytest.raises(CatalogError):
        catalog.menu_create(1600, day, "d")                           # дубль даты и плана
    catalog.menu_add_item(menu_id, 1, dish("Каша", 300), "1.5", "d")
    detail = catalog.menu_detail(menu_id)
    assert detail["total"]["kcal"] == 450 and detail["empty_meals"] == [2, 3, 4, 5]
    with pytest.raises(CatalogError, match="5 приёмов"):
        catalog.menu_approve(menu_id, "d")
    with pytest.raises(CatalogError):
        catalog.menu_add_item(menu_id, 6, 1, "1", "d")
    with pytest.raises(CatalogError):
        catalog.menu_add_item(menu_id, 1, 999, "1", "d")              # нет такого блюда
    with pytest.raises(CatalogError):
        catalog.menu_add_item(menu_id, 1, 1, "50", "d")               # слишком много порций


def test_approved_menu_is_locked_until_returned_to_draft():
    menu_id = full_menu()
    with pytest.raises(CatalogError, match="утверждено"):
        catalog.menu_add_item(menu_id, 1, dish("Ещё"), "1", "d")
    catalog.menu_to_draft(menu_id, "d")
    catalog.menu_add_item(menu_id, 1, dish("Ещё2"), "1", "d")


def test_editing_dish_nutrition_reverts_approved_menus():
    menu_id = full_menu()
    dish_id = catalog.menu_detail(menu_id)["meals"][1]["items"][0]["id"]
    form = lambda **o: dict(name="Блюдо 1", kcal="320", meals=["1"], protein="10", fat="5", carbs="40",
                            allergens="", composition="овёс, вода", portion_g="200", **o)
    # меняется только название — меню остаётся утверждённым
    _, reverted = catalog.dish_save(dish_id, {**form(), "name": "Новое имя"}, "d")
    assert reverted == 0 and catalog.menu_by_id(menu_id)["status"] == "approved"
    # добавили аллерген — меню возвращается на повторное утверждение
    _, reverted = catalog.dish_save(dish_id, {**form(), "name": "Новое имя", "allergens": "орехи"}, "d")
    assert reverted == 1 and catalog.menu_by_id(menu_id)["status"] == "draft"
    assert catalog.menu_detail(menu_id)["allergens"] == ["орехи"]


def test_copy_menu_skips_existing_dates():
    menu_id = full_menu(approve=False)
    start = (today_local()).isoformat()
    created, skipped = catalog.menu_copy(menu_id, start, 3, "d")      # сегодня уже есть
    assert created == 2 and skipped == [start]
    copy = catalog.menu_get(1600, (today_local().fromordinal(today_local().toordinal() + 1)).isoformat())
    assert copy["status"] == "draft" and len(catalog.menu_detail(copy["id"])["meals"][3]["items"]) == 1
    with pytest.raises(CatalogError):
        catalog.menu_copy(menu_id, start, 99, "d")
    with pytest.raises(CatalogError):
        catalog.menu_copy(menu_id, "не дата", 1, "d")


def test_menu_with_big_deviation_needs_confirmation():
    day = today_local().isoformat()
    menu_id = catalog.menu_create(1600, day, "d")
    for no, kcal in ((1, 500), (2, 300), (3, 600), (4, 200), (5, 500)):       # 2100 при плане 1600
        catalog.menu_add_item(menu_id, no, dish(f"Б{no}", kcal, meals=(no,)), "1", "d")
    with pytest.raises(CatalogError, match="отличается от плана"):
        catalog.menu_approve(menu_id, "d")
    assert catalog.menu_by_id(menu_id)["status"] == "draft"
    catalog.menu_approve(menu_id, "d", confirm_deviation=True)
    assert catalog.menu_by_id(menu_id)["status"] == "approved"
