"""Read a CSV, tab-separated or Excel export into a list of rows."""

import csv
import io
import re
import zipfile
from xml.etree import ElementTree


class DeskError(ValueError):
    """A problem the person can fix. The message is shown to them as it is."""


def read_table(data):
    """Turn the bytes of a file into a list of {column: text} rows."""
    if data[:2] == b"PK":
        grid = _read_xlsx(data)
    else:
        text = _decode(data)
        grid = list(csv.reader(io.StringIO(text), delimiter=_delimiter(text)))

    grid = [[cell.strip() for cell in row] for row in grid]
    width = max((sum(map(bool, row)) for row in grid), default=0)

    if width < 2:
        raise DeskError("This file has no table in it. Export it as CSV or Excel, with the column names in the first row.")

    # Exports often start with a title or a date, so the header is the first row that is mostly filled.
    start = next(i for i, row in enumerate(grid) if sum(map(bool, row)) * 2 > width)
    header = grid[start]
    rows = []

    for number, row in enumerate(grid[start + 1 :], start + 2):
        if any(row):
            cells = {name: value for name, value in zip(header, row) if name}
            rows.append(cells | {"_row": number})

    if not rows:
        raise DeskError("This file has column names but no rows under them.")

    return rows


def _decode(data):
    if data[:2] in (b"\xff\xfe", b"\xfe\xff"):
        return data.decode("utf-16")

    try:
        return data.decode("utf-8-sig")
    except UnicodeDecodeError:
        return data.decode("cp1252", errors="replace")


def _delimiter(text):
    sample = "\n".join(text.splitlines()[:20])

    return max("\t;,|", key=sample.count)


def _read_xlsx(data):
    """The first sheet of an Excel file."""
    try:
        book = zipfile.ZipFile(io.BytesIO(data))
        sheets = [name for name in book.namelist() if re.fullmatch(r"xl/worksheets/sheet\d+\.xml", name)]
        sheet = ElementTree.fromstring(book.read(min(sheets, key=lambda name: int(re.search(r"\d+", name)[0]))))
        shared = []

        if "xl/sharedStrings.xml" in book.namelist():
            shared = [
                "".join(part.text or "" for part in item.iterfind(".//{*}t"))
                for item in ElementTree.fromstring(book.read("xl/sharedStrings.xml"))
            ]
    except (zipfile.BadZipFile, ElementTree.ParseError, ValueError) as error:
        raise DeskError("This Excel file can't be opened. Save it again as .xlsx or CSV and retry.") from error

    grid = []

    for row in sheet.iterfind(".//{*}row"):
        cells = []

        for cell in row.iterfind("{*}c"):
            column = 0

            for letter in re.match(r"[A-Z]+", cell.get("r", "A"))[0]:
                column = column * 26 + ord(letter) - 64

            cells += [""] * (column - 1 - len(cells))
            value = cell.findtext("{*}v") or ""

            if cell.get("t") == "s":
                value = shared[int(value)]
            elif cell.get("t") == "inlineStr":
                value = "".join(part.text or "" for part in cell.iterfind(".//{*}t"))

            cells.append(value)

        grid.append(cells)

    return grid


def plain(text):
    """Lower case, letters and digits only. Used to compare codes and column names."""
    return re.sub(r"[\W_]+", "", text.casefold())


def name_columns(rows, aliases):
    """Rename columns to our field names. `aliases` maps a field to the names people use for it."""
    lookup = {plain(name): field for field, names in aliases.items() for name in [field, *names]}
    found = {}

    for column in rows[0]:
        field = lookup.get(plain(column))

        if field and field not in found.values():
            found[column] = field

    renamed = [
        {field: row.get(column, "") for column, field in found.items()} | {"_row": row["_row"]} for row in rows
    ]

    return renamed, set(found.values())


def uses_decimal_comma(texts):
    """True when the numbers look like 1.234,56 and not 1,234.56."""
    # shortcut: a file whose only numbers look like 1.234 is read as 1.234, ask for the country if that comes up
    texts = list(texts)
    comma = sum(bool(re.search(r"\d,\d{1,2}\b(?![.,]\d)|\.\d{3},", text)) for text in texts)
    point = sum(bool(re.search(r"\d\.\d{1,2}\b(?![.,]\d)|,\d{3}\.", text)) for text in texts)

    return comma > point


def to_number(text, decimal_comma=False):
    """A number from text, or None when there isn't one. Reads SAP's trailing minus (12.50-) too."""
    digits = re.sub(r"[^\d.,\-Ee+]", "", str(text))
    thousands, mark = (".", ",") if decimal_comma else (",", ".")
    digits = digits.replace(thousands, "").replace(mark, ".")

    if digits.endswith("-"):
        digits = "-" + digits[:-1]

    try:
        return float(digits)
    except ValueError:
        return None
