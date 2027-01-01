"""Three-way match: purchase order, delivery note and invoice, line by line."""

import re
from collections import defaultdict

from .tables import DeskError, name_columns, plain, read_table, to_number, uses_decimal_comma

COLUMNS = {
    "item": ["item code", "material", "material number", "article", "article no", "sku", "part number", "code", "matnr"],
    "name": ["description", "text", "short text", "item description", "product", "maktx"],
    "quantity": ["qty", "order quantity", "ordered", "received", "delivered", "invoiced", "pieces", "menge"],
    "unit": ["uom", "unit of measure", "meins"],
    "price": ["unit price", "net price", "price each", "netpr"],
    "amount": ["net amount", "line total", "total", "value", "net value"],
}
UNITS = "ea pc pcs pce st box bx car ctn kar set pair pr kg g l m roll pack pk".split()
CODE = re.compile(r"(?=.*\d)[A-Z0-9][A-Z0-9./-]{2,}$", re.I)
NUMBER = re.compile(r"[€$£₹]?-?\d[\d.,']*-?[€$£₹]?$")
SUMS = re.compile(r"^\W*(sub\s*-?total|total|net|vat|gst|hst|tax|balance|amount due|carried|freight|shipping)\b", re.I)


def read_document(data, text=None):
    """Lines from a CSV or Excel file (`data`) or from the words found in a PDF or photo (`text`)."""
    lines = _from_text(text) if text is not None else _from_table(read_table(data))

    if not lines:
        raise DeskError("I couldn't find any item lines in this document. Type them in, or try a sharper photo.")

    return lines


def _from_table(rows):
    rows, found = name_columns(rows, COLUMNS)

    if "quantity" not in found or not found & {"item", "name"}:
        raise DeskError("This file needs a quantity column and an item code or description column.")

    comma = uses_decimal_comma(row.get(field, "") for row in rows for field in ("price", "amount", "quantity"))
    lines = []

    for row in rows:
        quantity = to_number(row["quantity"], comma)
        price = to_number(row.get("price", ""), comma)
        amount = to_number(row.get("amount", ""), comma)

        if quantity is None:
            continue

        if price is None and amount is not None and quantity:
            price = amount / quantity

        lines.append(_line(row.get("item", ""), row.get("name", ""), quantity, row.get("unit", ""), price))

    return lines


def _line(item, name, quantity, unit, price, doubt=False):
    return {"item": item, "name": name, "quantity": quantity, "unit": unit.upper(), "price": price, "doubt": doubt}


def _from_text(text):
    comma = uses_decimal_comma(text.split())
    lines = []

    for raw in text.splitlines():
        if SUMS.match(raw):
            continue

        words = raw.replace("|", " ").split()
        end = len(words)
        tail = []  # the numbers and units at the end of the line, left to right

        while end and (NUMBER.match(words[end - 1]) or words[end - 1].casefold().strip(".") in [*UNITS, "eur", "usd", "cad", "inr", "x", "@"]):
            end -= 1
            tail.insert(0, words[end])

        unit = next((word.strip(".") for word in tail if word.casefold().strip(".") in UNITS), "")
        numbers = [(place, to_number(word, comma)) for place, word in enumerate(tail) if NUMBER.match(word)]
        numbers = [(place, value) for place, value in numbers if value is not None]
        found = _quantity_and_price([value for _, value in numbers], bool(unit))

        if found is None or end == 0:
            continue

        start, quantity, price, doubt = found
        head = words[:end] + tail[: numbers[start][0]]

        if len(head) > 1 and re.fullmatch(r"\d{1,3}\.?", head[0]):  # the line's position: 10, 20, 30
            head = head[1:]

        code = head[0] if CODE.match(head[0]) else ""
        name = " ".join(head[1:] if code else head)

        if code or unit:
            lines.append(_line(code, name, quantity, unit, price, doubt))

    return lines


def _quantity_and_price(values, has_unit):
    """Which of the trailing numbers are the quantity and the price? The ones that multiply to the amount."""
    for start in range(len(values) - 3, -1, -1):
        quantity, price, amount = values[start : start + 3]

        for per in (1, 100, 1000):  # suppliers also quote a price per 100 or per 1,000
            if quantity and abs(quantity * price / per - amount) <= max(0.011, amount * 0.0005):
                return start, quantity, price / per, False

    if len(values) >= 3:  # the sum doesn't work out, so a digit was misread or the supplier got it wrong
        return len(values) - 3, values[-3], values[-2], True

    if values and has_unit:  # a delivery note has no prices
        return 0, values[0], None, False

    return None


def match(order, receipt, invoice, price_limit=2.0, money_limit=50.0):
    """Compare the three documents. Limits: percent and money per line, whichever is reached first."""
    if not (order and receipt and invoice):
        raise DeskError("I need all three: the order, the delivery note and the invoice.")

    for name, lines in (("order", order), ("invoice", invoice)):
        empty = next((line for line in lines if line["price"] is None), None)

        if empty:
            raise DeskError(f"“{empty['name'] or empty['item']}” has no price on the {name}. Open Check lines and fill it in.")

    ordered, received, billed = _by_item(order, order), _by_item(receipt, order), _by_item(invoice, order)
    lines = []

    for key in dict.fromkeys([*ordered, *received, *billed]):
        was, came, bill = ordered.get(key), received.get(key), billed.get(key)
        problems = []
        allowed = 0.0
        amount = bill["quantity"] * bill["price"] if bill else 0.0

        if bill and not was:
            problems.append("Not on the order")
        elif bill:
            arrived = came["quantity"] if came else 0.0
            over = bill["price"] - was["price"]
            extra = over * bill["quantity"]
            too_dear = over > 0 and (extra > money_limit or over > was["price"] * price_limit / 100)
            allowed = min(bill["quantity"], arrived, was["quantity"]) * (was["price"] if too_dear else bill["price"])

            if bill["unit"] and was["unit"] and _unit(bill["unit"]) != _unit(was["unit"]):
                problems.append(f"Ordered in {was['unit']}, billed in {bill['unit']}")
                allowed = 0.0

            if too_dear:
                problems.append(f"Price is {_percent(over / was['price']) if was['price'] else 'not'} above the order")
            elif was["price"] and over < -0.1 * was["price"]:
                problems.append("Price is far below the order, check the unit")

            if not came:
                problems.append("Billed, but nothing has arrived")
            elif bill["quantity"] > arrived:
                problems.append(f"Billed for {_count(bill['quantity'])}, {_count(arrived)} arrived")

            if bill["quantity"] > was["quantity"]:
                problems.append(f"More than the {_count(was['quantity'])} ordered")

        if came and not was:
            problems.append("Arrived, but never ordered")
        elif was and came and not bill:
            problems.append("Arrived, not billed yet")

        shown = was or bill or came
        lines.append(
            {
                "item": shown["item"],
                "name": shown["name"],
                "unit": shown["unit"],
                "ordered": was and was["quantity"],
                "received": came and came["quantity"],
                "billed": bill and bill["quantity"],
                "order_price": was and was["price"],
                "bill_price": bill and bill["price"],
                "amount": round(amount, 2),
                "query": round(amount - allowed, 2),
                "problems": problems,
            }
        )

    lines.sort(key=lambda line: -line["query"])
    total = round(sum(line["amount"] for line in lines), 2)
    query = round(sum(line["query"] for line in lines), 2)

    return {"lines": lines, "total": total, "query": query, "pay": round(total - query, 2)}


def _by_item(lines, order):
    """Add up the lines per item, so part deliveries and split invoices don't look like mistakes."""
    codes = {plain(line["item"]): plain(line["item"]) for line in order if line["item"]}
    names = {tuple(sorted(re.findall(r"\w+", line["name"].casefold()))): plain(line["item"]) for line in order if line["name"]}
    totals = defaultdict(lambda: {"quantity": 0.0, "value": 0.0})

    for line in lines:
        words = tuple(sorted(re.findall(r"\w+", line["name"].casefold())))
        first = plain(line["name"].split(" ")[0])  # a code such as BL-L can end up at the start of the name
        key = codes.get(plain(line["item"])) or codes.get(first) or names.get(words) or plain(line["item"]) or " ".join(words)
        entry = totals[key]
        entry["quantity"] += line["quantity"]
        entry["value"] += line["quantity"] * (line["price"] or 0)
        entry.update(item=line["item"], name=line["name"], unit=line["unit"])

    for entry in totals.values():
        entry["price"] = entry.pop("value") / entry["quantity"] if entry["quantity"] else 0.0

    return dict(totals)


def _unit(unit):
    same = {"ST": "PC", "PCE": "PC", "PCS": "PC", "EA": "PC", "KAR": "CAR", "CTN": "CAR", "BX": "BOX", "PK": "PACK", "PR": "PAIR"}

    return same.get(unit, unit)


def _count(value):
    return f"{value:,.10g}"


def _percent(share):
    return f"{share * 100:.1f}%"
