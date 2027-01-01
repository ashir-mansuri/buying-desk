"""Did the supplier's price move, or only the currency? Rates come from the Bank of Canada."""

import json
import urllib.request

from .tables import DeskError

CURRENCIES = ["USD", "EUR", "INR", "CNY", "GBP", "JPY", "TWD", "MXN", "CHF"]
SOURCE = "https://www.bankofcanada.ca/valet/observations/" + ",".join(f"FX{code}CAD" for code in CURRENCIES) + "/json?recent="


def read_rates(reply):
    """{day: {currency: value in Canadian dollars}}, oldest day first."""
    days = {}

    for row in reply["observations"]:
        known = {code: float(row[f"FX{code}CAD"]["v"]) for code in CURRENCIES if row.get(f"FX{code}CAD", {}).get("v")}

        if known:
            days[row["d"]] = known | {"CAD": 1.0}

    if not days:
        raise DeskError("The Bank of Canada sent no rates. Try again later.")

    return dict(sorted(days.items()))


def rate_on(days, day, currency, home):
    """The rate on a day, or on the last working day before it."""
    past = [known for known in days if known <= day and currency in days[known] and home in days[known]]

    if not past:
        raise DeskError(f"The rates I have start on {min(days)}. Choose a later date.")

    return days[past[-1]][currency] / days[past[-1]][home]


def watch(days, home, deals, limit=2.0):
    """Split each deal's change in cost into the supplier's part and the currency's part."""
    today = max(days)
    results = []

    for deal in deals:
        then = rate_on(days, deal["agreed_on"], deal["currency"], home)
        now = rate_on(days, today, deal["currency"], home)
        before = deal["agreed_price"] * then
        after = deal["price_now"] * now

        # The price change is valued at the old rate, and the rate change on the new price, so the two add up.
        supplier = (deal["price_now"] - deal["agreed_price"]) * then
        currency = deal["price_now"] * (now - then)
        change = (after / before - 1) * 100 if before else 0.0

        results.append(
            deal
            | {
                "then": then,
                "now": now,
                "before": before,
                "after": after,
                "supplier": supplier,
                "currency_part": currency,
                "change": change,
                "year": (after - before) * deal["units"],
                "alert": abs(change) >= limit,
            }
        )

    history = {code: [days[day][code] / days[day][home] if code in days[day] and home in days[day] else None for day in days] for code in CURRENCIES + ["CAD"]}

    return {"today": today, "days": list(days), "history": history, "deals": results}


def moved(days, home, currencies, limit, back=20):
    """For the daily check: currencies that moved more than `limit` percent in the last `back` working days."""
    dates = list(days)
    start, today = dates[max(len(dates) - 1 - back, 0)], dates[-1]
    changes = {code: (rate_on(days, today, code, home) / rate_on(days, start, code, home) - 1) * 100 for code in currencies}

    return start, today, {code: change for code, change in changes.items() if abs(change) >= limit}


def fetch(recent=30):
    question = urllib.request.Request(SOURCE + str(recent), headers={"User-Agent": "buying-desk"})

    with urllib.request.urlopen(question, timeout=30) as reply:
        return read_rates(json.load(reply))
