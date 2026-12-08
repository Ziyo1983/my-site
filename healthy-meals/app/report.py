"""Простой отчёт для владельца: клиенты, абонементы, оплаты, доставки и что требует внимания."""
from datetime import date, timedelta

from . import delivery
from .db import connect, local_date, today_local

ENDING_SOON_DAYS = 7
RECENT_FINISHED_DAYS = 30


def month_bounds(month: date) -> tuple[date, date]:
    first = month.replace(day=1)
    nxt = (first.replace(day=28) + timedelta(days=4)).replace(day=1)
    return first, nxt


def shift_month(month: date, delta: int) -> date:
    index = month.year * 12 + month.month - 1 + delta
    return date(index // 12, index % 12 + 1, 1)


def parse_month(text: str | None, today: date) -> date:
    try:
        year, mon = (text or "").split("-")
        return date(int(year), int(mon), 1)
    except (ValueError, AttributeError):
        return today.replace(day=1)


def _in_month(iso: str, first: date, nxt: date) -> bool:
    return first <= local_date(iso) < nxt


def build(month: date, today: date | None = None) -> dict:
    today = today or today_local()
    first, nxt = month_bounds(month)
    prefilter_from = (first - timedelta(days=1)).isoformat()      # запас на часовые пояса
    prefilter_to = (nxt + timedelta(days=1)).isoformat()
    report: dict = {"month": first, "today": today}

    with connect() as conn:
        # --- заявки и клиенты ---
        reqs = [r for r in conn.execute("SELECT * FROM requests WHERE created_at >= ? AND created_at < ?",
                                        (prefilter_from, prefilter_to)).fetchall() if _in_month(r["created_at"], first, nxt)]
        by_status = {k: 0 for k in ("new", "review", "approved", "rejected")}
        for r in reqs:
            by_status[r["status"]] += 1
        report["requests"] = {"total": len(reqs), "by_status": by_status,
                              "special": sum(1 for r in reqs if r["special_case"])}
        report["clients_total"] = conn.execute("SELECT COUNT(*) FROM clients").fetchone()[0]

        # --- абонементы ---
        subs_all = conn.execute(
            """SELECT s.*, c.name AS client_name,
                      COALESCE((SELECT SUM(amount) FROM payments p WHERE p.subscription_id = s.id), 0) AS paid
               FROM subscriptions s JOIN clients c ON c.id = s.client_id""").fetchall()
        created = [s for s in subs_all if s["status"] != "cancelled" and _in_month(s["created_at"], first, nxt)]
        active = [s for s in subs_all if s["status"] == "active" and s["start_date"] <= today.isoformat() <= s["end_date"]]
        pending = [s for s in subs_all if s["status"] == "pending_payment"]
        report["subscriptions"] = {
            "created": len(created), "active_now": len(active),
            "pending": len(pending), "pending_sum": sum(s["price"] - s["paid"] for s in pending),
            "pending_list": pending}

        def renewed(sub) -> bool:
            return any(o["client_id"] == sub["client_id"] and o["status"] != "cancelled" and o["start_date"] > sub["end_date"]
                       for o in subs_all)

        soon_limit = (today + timedelta(days=ENDING_SOON_DAYS)).isoformat()
        asked = {r["client_id"] for r in conn.execute("SELECT client_id FROM renewals WHERE status = 'new'").fetchall()}
        report["ending_soon"] = [
            {"sub": s, "renewed": renewed(s), "asked": s["client_id"] in asked}
            for s in sorted(subs_all, key=lambda x: x["end_date"])
            if s["status"] == "active" and today.isoformat() <= s["end_date"] <= soon_limit]
        recent_limit = (today - timedelta(days=RECENT_FINISHED_DAYS)).isoformat()
        report["lost"] = [s for s in sorted(subs_all, key=lambda x: x["end_date"], reverse=True)
                          if s["status"] == "active" and recent_limit <= s["end_date"] < today.isoformat() and not renewed(s)]

        # --- оплаты ---
        pays = [p for p in conn.execute("SELECT * FROM payments WHERE confirmed_at >= ? AND confirmed_at < ?",
                                        (prefilter_from, prefilter_to)).fetchall() if _in_month(p["confirmed_at"], first, nxt)]
        by_method: dict[str, int] = {}
        for p in pays:
            by_method[p["method"]] = by_method.get(p["method"], 0) + p["amount"]
        report["payments"] = {"total": sum(p["amount"] for p in pays), "count": len(pays),
                              "by_method": sorted(by_method.items(), key=lambda kv: -kv[1])}

        # --- доставки месяца (до сегодняшнего дня включительно) ---
        last_day = min(nxt - timedelta(days=1), today)
        rows = conn.execute("SELECT * FROM deliveries WHERE delivery_date >= ? AND delivery_date <= ?",
                            (first.isoformat(), last_day.isoformat())).fetchall() if last_day >= first else []
        counts = delivery.counts(rows)
        on_day = sum(1 for d in rows if d["status"] == "delivered" and d["delivered_at"]
                     and local_date(d["delivered_at"]).isoformat() == d["delivery_date"])
        report["deliveries"] = {"total": len(rows), "counts": counts, "on_day": on_day,
                                "late": counts["delivered"] - on_day}

        # --- требуют внимания ---
        report["unclosed"] = conn.execute(
            """SELECT COUNT(*) FROM deliveries WHERE delivery_date < ? AND status IN ('planned', 'ready', 'on_way', 'problem')""",
            (today.isoformat(),)).fetchone()[0]
        report["open_problems"] = conn.execute("SELECT COUNT(*) FROM deliveries WHERE status = 'problem'").fetchone()[0]

        # --- 14 последних дней ---
        start14 = today - timedelta(days=13)
        daily = {}
        for d in conn.execute("SELECT delivery_date, status FROM deliveries WHERE delivery_date BETWEEN ? AND ?",
                              (start14.isoformat(), today.isoformat())).fetchall():
            row = daily.setdefault(d["delivery_date"], {k: 0 for k in delivery.STATUSES})
            row[d["status"]] += 1
        report["daily"] = [{"day": (today - timedelta(days=i)), "counts": daily.get((today - timedelta(days=i)).isoformat())}
                           for i in range(14)]

        # --- меню на ближайшие 3 дня: кому не хватает утверждённого меню ---
        gaps = []
        for offset in range(3):
            d = (today + timedelta(days=offset)).isoformat()
            plans: dict[int, int] = {}
            for s in active_for(subs_all, d):
                special = conn.execute("SELECT special_case FROM requests WHERE id = ?", (s["request_id"],)).fetchone()
                if special and special["special_case"]:
                    continue
                plans[s["kcal"]] = plans.get(s["kcal"], 0) + 1
            for kcal, n in sorted(plans.items()):
                menu = conn.execute("SELECT status FROM menus WHERE kcal = ? AND menu_date = ?", (kcal, d)).fetchone()
                if menu is None or menu["status"] != "approved":
                    gaps.append({"day": date.fromisoformat(d), "kcal": kcal, "clients": n,
                                 "state": "черновик" if menu else "не создано"})
        report["menu_gaps"] = gaps
    return report


def active_for(subs, day: str):
    return [s for s in subs if s["status"] == "active" and s["start_date"] <= day <= s["end_date"]]
