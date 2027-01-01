"""Read a stock list, then compare what was counted with what the system says."""

from .tables import DeskError, name_columns, to_number, uses_decimal_comma

COLUMNS = {
    "code": ["barcode", "ean", "ean11", "gtin", "upc", "sku", "item", "item code", "material", "material number", "matnr"],
    "name": ["description", "material description", "maktx", "product"],
    "place": ["location", "bin", "storage bin", "shelf", "lgpla"],
    "book": ["book quantity", "quantity", "qty", "stock", "on hand", "unrestricted", "labst"],
    "class": ["abc", "abc class", "abcin", "count class"],
    "cost": ["unit cost", "price", "standard price", "stprs"],
}

# How far off a count may be before it has to be repeated. Commonly taught in APICS material.
ALLOWED = {"A": 0.002, "B": 0.01, "C": 0.05}


def read_stock(rows):
    rows, found = name_columns(rows, COLUMNS)

    if not {"code", "book"} <= found:
        raise DeskError("This list needs a barcode or item code column and a quantity column.")

    comma = uses_decimal_comma(row.get(field, "") for row in rows for field in ("book", "cost"))

    return [
        {
            "code": row["code"],
            "name": row.get("name") or row["code"],
            "place": row.get("place", ""),
            "book": to_number(row["book"], comma) or 0,
            "class": row.get("class", "").upper(),
            "cost": to_number(row.get("cost", ""), comma) or 0,
        }
        for row in rows
        if row["code"]
    ]


def differences(items):
    """Only items that were counted are judged. `counted` is missing for the rest."""
    counted = [item for item in items if item.get("counted") is not None]
    lines = []

    for item in counted:
        gap = item["counted"] - item["book"]
        lines.append(item | {"gap": gap, "value": gap * item["cost"], "ok": abs(gap) <= item["book"] * ALLOWED.get(item["class"], 0)})

    lines.sort(key=lambda line: (line["ok"], -abs(line["value"]), -abs(line["gap"])))

    return {
        "lines": lines,
        "left": len(items) - len(counted),
        "accuracy": sum(line["ok"] for line in lines) / len(lines) if lines else None,
        "net": sum(line["value"] for line in lines),
        "gross": sum(abs(line["value"]) for line in lines),
    }
