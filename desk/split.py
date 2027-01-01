"""How much to buy from each supplier: what a year costs, and what happens when one of them stops."""

import math
from statistics import NormalDist

from .tables import DeskError

WEEKS = 52
STEP = 5  # shares move in steps of 5%


def evaluate(need, suppliers, shares):
    """The yearly cost of one split. `shares` are percentages that add up to 100."""
    weekly = need["units"] / WEEKS
    buying = [(supplier, share / 100) for supplier, share in zip(suppliers, shares) if share]
    average = sum(share * (supplier["price"] + supplier["extra"]) for supplier, share in buying)

    # One safety stock covers all suppliers together. Adding up a separate one for each overstates it.
    swing = sum(one * two * min(a["lead"], b["lead"]) for a, one in buying for b, two in buying) * (weekly * need["swing"] / 100) ** 2
    late = sum((share * supplier["spread"]) ** 2 for supplier, share in buying) * weekly**2
    safety = NormalDist().inv_cdf(need["service"] / 100) * math.sqrt(swing + late)
    parts = []

    for supplier, share in zip(suppliers, shares):
        units = need["units"] * share / 100
        each = supplier["price"] + supplier["extra"]
        keep = each * need["holding"] / 100  # holding one unit for a year

        if not units:
            parts.append({"share": 0, "units": 0, "buy": 0.0, "stock": 0.0, "risk": 0.0, "short": 0.0})
            continue

        # Order the cheapest batch size, unless the supplier insists on a bigger one.
        best = math.sqrt(2 * units * need["order_cost"] / keep) if keep else units
        batch = max(best, supplier["minimum"])
        flow = units / WEEKS

        parts.append(
            {
                "share": share,
                "units": units,
                "batch": batch,
                "buy": units * each,
                "stock": units / batch * need["order_cost"] + (batch / 2 + flow * supplier["lead"]) * keep,
                "cover": safety / weekly + batch / 2 / flow,  # weeks you can sell without this supplier
            }
        )

    for supplier, share, part in zip(suppliers, shares, parts):
        if share:
            part["short"] = _short_units(need, suppliers, shares, supplier, share, part["cover"])
            part["risk"] = supplier["stop_chance"] / 100 * part["short"] * need["loss"]

    safety_cost = safety * average * need["holding"] / 100

    return {
        "shares": list(shares),
        "buy": sum(part["buy"] for part in parts),
        "stock": sum(part["stock"] for part in parts) + safety_cost,
        "risk": sum(part["risk"] for part in parts),
        "total": sum(part["buy"] + part["stock"] + part["risk"] for part in parts) + safety_cost,
        "safety": safety,
        "worst": max(part["short"] for part in parts) * need["loss"],
        "suppliers": parts,
    }


def _short_units(need, suppliers, shares, stopped, share, cover):
    """Units you can't supply if this supplier stops: your stock runs out, then the others try to fill the gap.

    Only suppliers you already buy from can help, because a new one takes too long to approve."""
    weekly = need["units"] / WEEKS
    flow = weekly * share / 100
    gap = max(stopped["stop_weeks"] - cover, 0)
    helped = 0.0

    for other, other_share in zip(suppliers, shares):
        if other is not stopped and other_share:
            usual = weekly * other_share / 100
            spare = min(max(other["capacity"] / WEEKS - usual, 0), usual * need["boost"] / 100)
            late = max(other["lead"] - cover, 0)  # their extra goods still have to travel
            helped += spare * max(gap - late, 0)

    # The same storm or port strike may stop the others too. Without this, splitting always looks too good.
    return flow * gap - min(helped, flow * gap) * (1 - need["together"] / 100)


def best_split(need, suppliers, current=None):
    """Try every split in steps of 5% and keep the cheapest, next to each supplier on its own."""
    if not 2 <= len(suppliers) <= 4:
        raise DeskError("Add between two and four suppliers.")

    if need["units"] <= 0:
        raise DeskError("Enter how many units you need in a year.")

    limits = [min(int(supplier["capacity"] * 100 / need["units"] / STEP), 100 // STEP) for supplier in suppliers]

    if sum(limits) < 100 // STEP:
        raise DeskError("These suppliers can't make enough between them. Raise a capacity or add a supplier.")

    options = [evaluate(need, suppliers, shares) for shares in _every_split(limits, 100 // STEP)]
    alone = {option["shares"].index(100): option for option in options if 100 in option["shares"]}

    within = [option for option in options if option["worst"] <= need["limit"]] if need["limit"] else options
    best = min(within or options, key=lambda option: option["total"] if within else option["worst"])
    single = min(alone.values(), key=lambda option: option["total"], default=None)

    return {
        "best": best,
        "within": bool(within),
        "break_even": _break_even(best, single, suppliers) if single and single is not best else None,
        "alone": [alone.get(number) for number in range(len(suppliers))],
        "current": evaluate(need, suppliers, current) if current else None,
        "limits": [limit * STEP for limit in limits],
        "tried": len(options),
    }


def _break_even(split, single, suppliers):
    """How likely must a stop at the single supplier be, per year, before splitting pays for itself?"""
    number = single["shares"].index(100)
    chance = suppliers[number]["stop_chance"] / 100

    if not chance:
        return None

    alone, shared = single["suppliers"][number]["risk"] / chance, split["suppliers"][number]["risk"] / chance
    extra = (split["total"] - shared * chance) - (single["total"] - alone * chance)

    return {"supplier": number, "chance": extra / (alone - shared) * 100} if alone > shared else None


def _every_split(limits, left):
    if len(limits) == 1:
        if left <= limits[0]:
            yield (left * STEP,)

        return

    for take in range(min(limits[0], left) + 1):
        for rest in _every_split(limits[1:], left - take):
            yield (take * STEP, *rest)
