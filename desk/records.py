"""Check an SAP material or vendor export for duplicates, gaps and slips."""

import re
import unicodedata
from collections import Counter, defaultdict
from difflib import SequenceMatcher
from functools import lru_cache
from statistics import median

from .tables import DeskError, name_columns, plain, to_number, uses_decimal_comma

MATERIAL = {
    "MATNR": ["Material", "Material number", "Item", "Item code", "SKU", "Article", "Part number"],
    "WERKS": ["Plant", "Plnt", "Site"],
    "MAKTX": ["Description", "Material description", "Short text", "Name"],
    "MATKL": ["Material group", "Matl group", "Group", "Category"],
    "MEINS": ["Base unit", "Base unit of measure", "BUn", "Unit", "UoM"],
    "EKGRP": ["Purchasing group", "PGr", "Buyer"],
    "BESKZ": ["Procurement type"],
    "DISMM": ["MRP type", "Typ"],
    "MINBE": ["Reorder point"],
    "EISBE": ["Safety stock"],
    "PLIFZ": ["Planned delivery time", "Planned deliv. time", "PDT", "Lead time"],
    "STPRS": ["Standard price", "Price", "Unit cost"],
    "VERPR": ["Moving price", "Moving average price"],
    "PEINH": ["Price unit", "Per"],
    "EAN11": ["EAN", "GTIN", "EAN/UPC", "UPC", "Barcode"],
    "BRGEW": ["Gross weight"],
    "NTGEW": ["Net weight"],
    "GEWEI": ["Weight unit", "Unit of weight"],
}
VENDOR = {
    "LIFNR": ["Vendor", "Vendor number", "Supplier", "Supplier number", "Creditor"],
    "BUKRS": ["Company code", "CoCd", "EKORG", "Purchasing organization"],
    "NAME1": ["Name", "Name 1", "Vendor name", "Supplier name"],
    "LAND1": ["Country", "Country key", "Cty"],
    "ORT01": ["City"],
    "PSTLZ": ["Postal code", "Postcode", "ZIP"],
    "STCD1": ["Tax number", "Tax number 1", "Tax ID", "GSTIN"],
    "STCEG": ["VAT", "VAT number", "VAT registration no."],
    "ZTERM": ["Payment terms", "Terms of payment", "PayT"],
    "IBAN": ["Bank account", "BANKN"],
}

FIX, LOOK = "fix", "look"

# What each check is called, how urgent it is, and why anyone should care.
CHECKS = {
    "number_twice": (FIX, "Same number on two rows", "Two rows with one number can't both be right, so stock or spend is split between them."),
    "no_description": (FIX, "No usable description", "Nobody can tell what this is, so somebody will create it again."),
    "no_unit": (FIX, "No base unit", "Without a unit, a quantity of 10 could mean 10 pieces or 10 boxes."),
    "no_group": (LOOK, "No material group", "It drops out of every spend report."),
    "no_trigger": (FIX, "Reorder planning with no reorder point", "MRP type VB waits for stock to reach the reorder point. With none set, no order is ever proposed."),
    "late_trigger": (FIX, "Reorder point below safety stock", "The order goes out only after the safety stock is already being used."),
    "levels_ignored": (LOOK, "Stock levels set, planning switched off", "MRP type ND ignores the reorder point and safety stock someone typed in."),
    "no_lead_time": (LOOK, "Bought item with no delivery time", "Planning assumes the goods arrive the same day, so orders go out late."),
    "no_buyer": (LOOK, "Bought item with no buyer", "No purchasing group means nobody owns it."),
    "no_price": (FIX, "No price", "Stock of this item is worth nothing on paper."),
    "bad_price_unit": (FIX, "Price unit is empty or zero", "The price can't be worked out per piece."),
    "price_slip": (LOOK, "Price far from the rest of its group", "Usually a price per 100 or 1,000 typed as a price per piece, or the other way round."),
    "net_over_gross": (FIX, "Net weight above gross weight", "The goods can't weigh more without their packaging."),
    "no_weight_unit": (FIX, "Weight with no unit", "Freight is worked out from this number, and it could be grams or kilos."),
    "weight_slip": (LOOK, "Weight far from the rest of its group", "Usually grams typed as kilos."),
    "bad_barcode": (FIX, "Barcode fails its check digit", "A scanner will reject it or read a different product."),
    "broken_barcode": (FIX, "Barcode damaged by Excel", "Excel turned it into a rounded number. The lost digits can't be recovered from this file."),
    "barcode_twice": (LOOK, "One barcode on two materials", "Often the same item created twice."),
    "negative": (FIX, "Negative value", "None of these fields can be below zero."),
    "odd_unit": (LOOK, "Unit unlike the rest of its group", "One item counted in kilos among hundreds counted in pieces is usually a slip."),
    "same_item": (LOOK, "Looks like the same item twice", "Two numbers for one item split its stock, its demand and its price agreements."),
    "no_country": (FIX, "No country", "Tax and payment both depend on it."),
    "no_tax": (LOOK, "No tax or VAT number", "You may not be able to reclaim the tax, or prove who you paid."),
    "no_terms": (LOOK, "No payment terms", "Invoices fall due at once, and early payment discounts are missed."),
    "bad_iban": (FIX, "IBAN fails its check digits", "The bank will refuse this payment."),
    "tax_twice": (FIX, "One tax number on two vendors", "Almost always the same company entered twice, which is how invoices get paid twice."),
    "bank_twice": (FIX, "One bank account on two vendors", "It may be a duplicate or a shared group account. Confirm it before the next payment."),
    "same_vendor": (LOOK, "Looks like the same vendor twice", "Spend is split, so you negotiate with half the volume."),
}

SAME_UNIT = {"ST": "PC", "PCE": "PC", "PCS": "PC", "EA": "PC", "KAR": "CAR", "CT": "CAR", "CTN": "CAR", "BX": "BOX", "KGM": "KG", "GRM": "G", "GR": "G"}
KILOS = {"KG": 1, "G": 0.001, "LB": 0.45359237, "TO": 1000}
LEGAL = set("gmbh ag kg co inc incorporated corp corporation ltd limited llc llp lp plc pvt private sa srl spa bv nv oy ab as company and und the".split())
SIZES = set("xs s m l xl xxl".split())


def check_records(rows):
    """Find out which kind of export this is and run its checks."""
    materials, material_columns = name_columns(rows, MATERIAL)
    vendors, vendor_columns = name_columns(rows, VENDOR)

    if "LIFNR" in vendor_columns and "NAME1" in vendor_columns:
        return _report("vendor", vendors, vendor_columns, VENDOR, _check_vendors(vendors, vendor_columns), "LIFNR")

    if "MATNR" in material_columns and len(material_columns) > 1:
        return _report("material", materials, material_columns, MATERIAL, _check_materials(materials, material_columns), "MATNR")

    raise DeskError("I can't find a material number (MATNR) or a vendor number (LIFNR) column. Put the column names in the first row.")


def _report(kind, rows, columns, aliases, findings, key):
    groups = defaultdict(list)

    for check, members, detail in findings:
        groups[check].append({"rows": [row["_row"] for row in members], "ids": [row[key] for row in members], "detail": detail})

    touched = {row for found in groups.values() for finding in found for row in finding["rows"]}
    order = sorted(groups, key=lambda check: (CHECKS[check][0] != FIX, -len(groups[check])))

    return {
        "kind": kind,
        "rows": len(rows),
        "touched": len(touched),
        "fix": sum(len(found) for check, found in groups.items() if CHECKS[check][0] == FIX),
        "look": sum(len(found) for check, found in groups.items() if CHECKS[check][0] == LOOK),
        "absent": [f"{field} ({aliases[field][0].lower()})" for field in aliases if field not in columns],
        "groups": [
            {"check": check, "level": CHECKS[check][0], "title": CHECKS[check][1], "why": CHECKS[check][2], "findings": groups[check]}
            for check in order
        ],
    }


def _check_materials(rows, columns):
    comma = uses_decimal_comma(row.get(field, "") for row in rows for field in ("STPRS", "BRGEW", "NTGEW", "MINBE"))
    numbers = ("MINBE", "EISBE", "PLIFZ", "STPRS", "VERPR", "PEINH", "BRGEW", "NTGEW")

    for row in rows:
        row["n"] = {field: to_number(row.get(field, ""), comma) or 0 for field in numbers}
        row["price"] = row["n"]["STPRS"] or row["n"]["VERPR"]  # which one counts depends on the item
        row["unit"] = SAME_UNIT.get(row.get("MEINS", "").upper(), row.get("MEINS", "").upper())
        row["bought"] = row.get("BESKZ", "").upper() in ("F", "X")

    def has(*fields):
        return all(field in columns for field in fields)

    def each(check, test, detail, *fields):
        """One finding for every row that fails a test, if the export has the columns the test needs."""
        if has(*fields):
            yield from ((check, [row], detail(row)) for row in rows if test(row, row["n"]))

    name = lambda row: row.get("MAKTX", "") or "No description"
    number = lambda field: lambda row: f"{name(row)}: {row[field]}"

    yield from _repeats("number_twice", rows, lambda row: (row["MATNR"].lstrip("0"), row.get("WERKS", "")), lambda row: name(row))
    yield from each("no_description", lambda row, n: len(row["MAKTX"]) < 5 or re.search(r"\b(test|dummy|do not use)\b", row["MAKTX"], re.I), name, "MAKTX")
    yield from each("no_unit", lambda row, n: not row["MEINS"], name, "MEINS")
    yield from each("no_group", lambda row, n: not row["MATKL"], name, "MATKL")
    yield from each("no_trigger", lambda row, n: row["DISMM"] == "VB" and n["MINBE"] <= 0, name, "DISMM", "MINBE")
    yield from each(
        "late_trigger",
        lambda row, n: row["DISMM"] in ("VB", "VM") and 0 < n["MINBE"] < n["EISBE"],
        lambda row: f"{name(row)}: reorder at {row['MINBE']}, safety stock {row['EISBE']}",
        "DISMM", "MINBE", "EISBE",
    )
    yield from each("levels_ignored", lambda row, n: row["DISMM"] == "ND" and (n["MINBE"] > 0 or n["EISBE"] > 0), name, "DISMM", "MINBE", "EISBE")
    yield from each("no_lead_time", lambda row, n: row["bought"] and n["PLIFZ"] == 0, name, "BESKZ", "PLIFZ")
    yield from each("no_buyer", lambda row, n: row["bought"] and not row["EKGRP"], name, "BESKZ", "EKGRP")

    if has("STPRS") or has("VERPR"):
        yield from (("no_price", [row], name(row)) for row in rows if row["price"] == 0)

    yield from each("bad_price_unit", lambda row, n: n["PEINH"] <= 0, name, "PEINH")
    yield from each(
        "net_over_gross",
        lambda row, n: n["NTGEW"] > n["BRGEW"] > 0,
        lambda row: f"{name(row)}: net {row['NTGEW']}, gross {row['BRGEW']}",
        "NTGEW", "BRGEW",
    )
    yield from each("no_weight_unit", lambda row, n: n["BRGEW"] > 0 and not row["GEWEI"], number("BRGEW"), "BRGEW", "GEWEI")
    yield from each("negative", lambda row, n: min(n.values()) < 0, name)
    yield from each("broken_barcode", lambda row, n: re.search(r"\dE\+?\d", row["EAN11"], re.I), number("EAN11"), "EAN11")
    yield from each("bad_barcode", lambda row, n: row["EAN11"].isdigit() and not barcode_ok(row["EAN11"]), number("EAN11"), "EAN11")

    if has("EAN11"):
        yield from _repeats("barcode_twice", rows, lambda row: row["EAN11"].zfill(14) if barcode_ok(row["EAN11"]) else None, name, other="MATNR")

    if has("MATKL"):
        groups = defaultdict(list)

        for row in rows:
            groups[row["MATKL"]].append(row)

        price = lambda row: row["price"] / (row["n"]["PEINH"] or 1)
        weight = lambda row: row["n"]["BRGEW"] * KILOS.get(row.get("GEWEI", "").upper(), 0)

        for group, members in groups.items():
            if not group:
                continue

            yield from _outliers("price_slip", members, price, 30, lambda row, usual: f"{name(row)}: {price(row):,.2f} each, the group is usually near {usual:,.2f}")
            yield from _outliers("weight_slip", members, weight, 200, lambda row, usual: f"{name(row)}: {weight(row):,.3g} kg, the group is usually near {usual:,.3g} kg")
            units = Counter(row["unit"] for row in members if row["unit"])

            if units and len(members) >= 8:
                usual, times = units.most_common(1)[0]

                if times >= 0.85 * len(members):
                    yield from (("odd_unit", [row], f"{name(row)}: {row['MEINS']}, the group uses {usual}") for row in members if row["unit"] not in ("", usual))

    if has("MAKTX"):
        for one, two in _pairs(_once(rows, "MATNR"), lambda row: row["MAKTX"], lambda row: ""):
            yield "same_item", [one, two], f"{one['MAKTX']} / {two['MAKTX']}"


def _check_vendors(rows, columns):
    name = lambda row: row["NAME1"] or "No name"
    clean = lambda field: lambda row: _real_id(row.get(field, ""))

    yield from _repeats("number_twice", rows, lambda row: (row["LIFNR"].lstrip("0"), row.get("BUKRS", "")), name)
    yield from (("no_description", [row], "This vendor has no name") for row in rows if not row["NAME1"])

    if "LAND1" in columns:
        yield from (("no_country", [row], name(row)) for row in rows if not row["LAND1"])

    if "ZTERM" in columns:
        yield from (("no_terms", [row], name(row)) for row in rows if not row["ZTERM"])

    if "STCD1" in columns or "STCEG" in columns:
        yield from (("no_tax", [row], name(row)) for row in rows if not clean("STCD1")(row) and not clean("STCEG")(row))

    settled = set()

    for check, field in (("tax_twice", "STCEG"), ("tax_twice", "STCD1"), ("bank_twice", "IBAN")):
        for finding in _repeats(check, rows, clean(field), name, other="LIFNR"):
            pair = (check, tuple(row["_row"] for row in finding[1]))

            if pair not in settled:
                settled.add(pair)
                yield finding

    if "IBAN" in columns:
        for row in rows:
            account = plain(row["IBAN"]).upper()

            if re.match(r"[A-Z]{2}\d\d", account) and not iban_ok(account):
                yield "bad_iban", [row], f"{name(row)}: {row['IBAN']}"

    known = {rows for _, rows in settled}

    for one, two in _pairs(_once(rows, "LIFNR"), lambda row: row["NAME1"], lambda row: row.get("LAND1", "").upper(), drop=LEGAL):
        place = any(one.get(field) and plain(one[field]) == plain(two.get(field, "")) for field in ("PSTLZ", "ORT01"))
        same = _words(one["NAME1"], LEGAL) == _words(two["NAME1"], LEGAL)

        # A name on its own proves little: Northern and Southern Bearings are two companies.
        if (place or same) and (one["_row"], two["_row"]) not in known:
            city = f", both in {one['ORT01']}" if place and one.get("ORT01") else ""
            yield "same_vendor", [one, two], f"{one['NAME1']} / {two['NAME1']}{city}"


def _repeats(check, rows, key, detail, other=None):
    """Rows sharing a key. With `other`, only when they also differ in that field."""
    groups = defaultdict(list)

    for row in rows:
        groups[key(row)].append(row)

    for value, members in groups.items():
        if value and value != ("", "") and len(members) > 1 and (other is None or len({row[other] for row in members}) > 1):
            yield check, members, " / ".join(dict.fromkeys(detail(row) for row in members))


def _once(rows, field):
    """One row per number. An export often repeats an item for every plant, or a vendor for every company."""
    return list({row[field].lstrip("0"): row for row in reversed(rows)}.values())[::-1]


def _outliers(check, members, value, factor, detail):
    values = [value(row) for row in members if value(row) > 0]

    if len(values) < 5:
        return

    usual = median(values)
    yield from ((check, [row], detail(row, usual)) for row in members if value(row) > usual * factor or 0 < value(row) < usual / factor)


def _words(text, drop=frozenset()):
    """A name as a sorted list of plain words, with sizes such as M8 x 40 joined up."""
    text = text.replace("ß", "ss").replace("&", " and ").casefold()

    text = text.replace("ä", "ae").replace("ö", "oe").replace("ü", "ue")
    text = "".join(letter for letter in unicodedata.normalize("NFKD", text) if not unicodedata.combining(letter))
    text = re.sub(r"(?<=\d)\s*[x×*]\s*(?=\d)", "x", text)
    text = re.sub(r"(?<=\d)\s+(?=(mm|cm|ml|kg|g|l|v|w|m)\b)", "", text)
    words = re.findall(r"[\w./-]*\w", text)

    return sorted(word for word in words if word not in drop) or sorted(words)


def _pairs(rows, text, block, drop=frozenset()):
    """Pairs of rows whose names mean the same: every word has a partner, and at most one word is extra.

    Words holding a digit and clothing sizes must match exactly, or M8x40 and M8x45 would pass as one bolt."""
    shelves = defaultdict(list)
    names = {}

    for row in rows:
        words = _words(text(row), drop)
        exact = tuple(word for word in words if re.search(r"\d", word) or word in SIZES)
        names[row["_row"]] = [word for word in words if word not in exact]

        for start in {word[:3] for word in names[row["_row"]]}:
            shelves[block(row), exact, start].append(row)

    seen = set()

    for shelf in shelves.values():
        # shortcut: a shelf of over 400 names is skipped to stay fast, split it by material group if real files hit this
        if len(shelf) > 400:
            continue

        for number, one in enumerate(shelf):
            for two in shelf[number + 1 :]:
                pair = (one["_row"], two["_row"])

                if pair not in seen:
                    seen.add(pair)

                    if _same_words(names[pair[0]], names[pair[1]]):
                        yield one, two


@lru_cache(maxsize=200_000)
def _alike(one, two):
    """Two spellings of one word. The cache matters: the same few words meet again and again."""
    return one == two or SequenceMatcher(None, one, two).ratio() >= 0.8


def _same_words(one, two):
    short, long = sorted((one, two), key=len)

    if not short or len(long) - len(short) > 1 or (len(short) < 2 and short != long):
        return False

    spare = list(long)

    for word in short:
        partner = word if word in spare else next((other for other in spare if _alike(word, other)), None)

        if partner is None:
            return False

        spare.remove(partner)

    return True


def _real_id(text):
    """A tax or bank number without spaces, or nothing when it is only a placeholder."""
    value = plain(text).upper()

    return "" if len(value) < 5 or len(set(value)) == 1 else value


def barcode_ok(code):
    """The GS1 check digit: from the right, multiply by 3, 1, 3, 1 and round the sum up to ten."""
    if not code.isdigit() or len(code) not in (8, 12, 13, 14):
        return False

    total = sum(int(digit) * (1 if place % 2 else 3) for place, digit in enumerate(reversed(code[:-1])))

    return -total % 10 == int(code[-1])


def iban_ok(account):
    """Move the first four characters to the end, turn letters into numbers, and divide by 97."""
    moved = account[4:] + account[:4]

    return len(account) >= 15 and int("".join(str(int(letter, 36)) for letter in moved)) % 97 == 1
