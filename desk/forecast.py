"""Simple forecasts against machine learning, judged by what each one costs in stock."""

import math
from datetime import date, datetime, timedelta
from statistics import NormalDist, fmean, median, stdev

from .boost import fit_trees, predict
from .tables import DeskError, name_columns, to_number, uses_decimal_comma

COLUMNS = {
    "item": ["sku", "product", "material", "article", "item code", "product id", "matnr"],
    "date": ["week", "month", "day", "period", "week starting", "order date", "invoice date"],
    "quantity": ["qty", "sold", "sales", "units", "units sold", "demand", "menge"],
}
NAMES = {
    "last": "Last period again",
    "average": "Moving average",
    "smooth": "Exponential smoothing",
    "season": "Same time last year",
    "learned": "Machine learning",
}
WINDOW = 8  # periods in the moving average
REFIT = 4  # the trees are trained again every four periods
EXAMPLES = 2000  # the most examples one training uses
PATTERNS = ("%Y-%m-%d", "%d.%m.%Y", "%d/%m/%Y", "%m/%d/%Y", "%Y/%m/%d", "%Y-%m", "%Y%m%d", "%d-%b-%Y")


def read_sales(rows):
    """Turn rows of sales into one evenly spaced history per item."""
    rows, found = name_columns(rows, COLUMNS)
    missing = {"item", "date", "quantity"} - found

    if missing:
        raise DeskError(f"I need three columns: item, date and quantity. Missing here: {', '.join(sorted(missing))}.")

    comma = uses_decimal_comma(row["quantity"] for row in rows)
    sales = []

    for row, day in zip(rows, _read_days(rows)):
        quantity = to_number(row["quantity"], comma)

        if quantity is None:
            raise DeskError(f"Row {row['_row']} has a quantity I can't read: “{row['quantity']}”.")

        sales.append((row["item"], day, quantity))

    days = sorted({day for _, day, _ in sales})

    if len(days) < 2:
        raise DeskError("All the sales are on one date. I need a history to test forecasts on.")

    gap = median((later - earlier).days for earlier, later in zip(days, days[1:]))

    if gap >= 20:
        season, slot = 12, lambda day: day.year * 12 + day.month - 1
        first = slot(days[0])
        label = lambda index: date((first + index) // 12, (first + index) % 12 + 1, 1)
    else:
        # Daily sales are added up by week: one shop's single days are mostly noise.
        season, slot = 52, lambda day: (day.toordinal() - 1) // 7
        first = slot(days[0])
        label = lambda index: date.fromordinal((first + index) * 7 + 1)  # a Monday

    length = slot(days[-1]) - first + 1
    history = {}

    for item, day, quantity in sales:
        history.setdefault(item, [0.0] * length)[slot(day) - first] += max(quantity, 0)

    return {
        "season": season,
        "labels": [label(index).isoformat() for index in range(length)],
        "history": history,
    }


def _read_days(rows):
    """One pattern has to fit the whole column. Otherwise 03/04 and 03/25 would be read in two different ways."""
    texts = [row["date"].strip() for row in rows]

    if all(text.isdigit() and 20000 < int(text) < 80000 for text in texts):  # Excel keeps dates as a count of days
        return [date(1899, 12, 30) + timedelta(int(text)) for text in texts]

    for pattern in PATTERNS:
        try:
            return [datetime.strptime(text[:10] if pattern == "%Y-%m-%d" else text, pattern).date() for text in texts]
        except ValueError:
            continue

    raise DeskError(f"I can't read the dates. Write them all the same way, like 2026-12-31. The first one here is “{texts[0]}”.")


# Every forecast answers one question: how much will sell, in total, over the next `span` periods?
# `past` holds only what was known on the day, so nothing from the future can leak in.


def last(past, span, season):
    return past[-1] * span


def average(past, span, season):
    return fmean(past[-WINDOW:]) * span


def smooth(past, span, season):
    def run(alpha):
        level, missed = past[0], 0.0

        for value in past[1:]:
            missed += (value - level) ** 2
            level += alpha * (value - level)

        return missed, level

    return min(run(step / 10) for step in range(1, 10))[1] * span


def same_season(past, span, season):
    return sum(past[len(past) - season + step] for step in range(span))


def features(past, span, season, index):
    """What the trees look at, scaled so that fast and slow items can learn from each other."""
    scale = fmean(past[-season:]) or 1.0
    recent = fmean(past[-4:])
    angle = 2 * math.pi * index / season
    row = [
        past[-1] / scale,
        recent / scale,
        fmean(past[-WINDOW:]) / scale,
        fmean(past[-13:]) / scale,
        same_season(past, span, season) / span / scale,
        stdev(past[-season:]) / scale,
        math.sin(angle),
        math.cos(angle),
    ]

    return row, scale * span


def learned(history, span, season, origins):
    """Forecasts from boosted trees, trained on all items together, for each origin in turn."""
    guesses = {item: {} for item in history}
    examples = []  # (day the answer was known, features, answer)

    for item, values in history.items():
        for origin in range(season, len(values) - span + 1):
            row, scale = features(values[:origin], span, season, origin)
            examples.append((origin + span, row, sum(values[origin : origin + span]) / scale))

    trees = None

    for count, origin in enumerate(origins):
        if count % REFIT == 0:
            known = [(row, answer) for day, row, answer in examples if day <= origin]
            # shortcut: with many items every n-th example is used, so a big file takes seconds and not minutes
            known = known[:: len(known) // EXAMPLES + 1]
            trees = fit_trees([row for row, _ in known], [answer for _, answer in known])

        for item, values in history.items():
            row, scale = features(values[:origin], span, season, origin)
            guesses[item][origin] = max(predict(trees, row), 0) * scale

    return guesses


def compare(sales, lead_time=2, holding=0.1, shortage=2.0):
    """Run every forecast over the last part of the history and add up the stock cost.

    `holding` is the cost of keeping one unit for one period, `shortage` the cost of being one unit short."""
    history, season = sales["history"], sales["season"]
    length = len(sales["labels"])
    span = lead_time + 1  # an order placed now has to last until the next one arrives
    test = min(season // 2, 26)
    warm = WINDOW + span + lead_time  # earlier forecasts, used only to learn how wrong each method usually is
    start = length - test

    if start - warm - span < season + 4:
        need = season + 4 + span + warm + test
        unit = "months" if season == 12 else "weeks"
        raise DeskError(f"This history covers {length} {unit}. A fair test needs at least {need}.")

    origins = range(start - warm, length)
    simple = {"last": last, "average": average, "smooth": smooth, "season": same_season}
    forecasts = {
        name: {item: {t: method(values[:t], span, season) for t in origins} for item, values in history.items()}
        for name, method in simple.items()
    }
    forecasts["learned"] = learned(history, span, season, origins)

    # Short of an item, you pay `shortage`; over, you pay `holding`. This is the share of periods worth covering.
    target = shortage / (shortage + holding)
    methods = []

    for name, by_item in forecasts.items():
        items = {item: _run(values, by_item[item], start, lead_time, holding, shortage, target) for item, values in history.items()}
        actual = sum(run["actual"] for run in items.values())
        methods.append(
            {
                "id": name,
                "name": NAMES[name],
                "error": sum(run["missed"] for run in items.values()) / actual if actual else None,
                "lean": sum(run["lean"] for run in items.values()) / actual if actual else None,
                "cost": sum(run["cost"] for run in items.values()),
                "holding": sum(run["holding"] for run in items.values()),
                "shortage": sum(run["shortage"] for run in items.values()),
                "items": {item: run["cost"] for item, run in items.items()},
            }
        )

    methods.sort(key=lambda method: method["cost"])

    return {
        "methods": methods,
        "span": span,
        "season": season,
        "test": test,
        "target": target,
        "labels": sales["labels"],
        "start": start,
        "history": history,
        "lines": {
            name: {item: [guesses[t] / span for t in range(start, length)] for item, guesses in by_item.items()}
            for name, by_item in forecasts.items()
        },
    }


def _run(values, forecast, start, lead_time, holding, shortage, target):
    """Play the test periods one by one: order up to the forecast plus safety stock, then see what sells."""
    span = lead_time + 1
    length = len(values)
    errors = {t: sum(values[t : t + span]) - forecast[t] for t in forecast if t + span <= length}
    factor = NormalDist().inv_cdf(target)
    stock, coming = None, [0.0] * lead_time
    held = short = 0.0

    # Ordering starts one lead time early, so the first test period already has goods on the way.
    for t in range(start - lead_time, length):
        seen = [error for origin, error in errors.items() if origin + span <= t]
        safety = factor * math.sqrt(fmean(error * error for error in seen))
        level = forecast[t] + safety

        if stock is None:  # everyone starts with the stock they would have asked for
            stock = level - sum(coming)

        coming.append(max(level - stock - sum(coming), 0))
        stock += coming.pop(0)
        stock -= values[t]

        if t >= start:
            held += max(stock, 0)
            short += max(-stock, 0)

    scored = [t for t in errors if t >= start]

    return {
        "actual": sum(sum(values[t : t + span]) for t in scored),
        "missed": sum(abs(errors[t]) for t in scored),
        "lean": sum(-errors[t] for t in scored),
        "holding": held * holding,
        "shortage": short * shortage,
        "cost": held * holding + short * shortage,
    }
