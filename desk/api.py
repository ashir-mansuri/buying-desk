"""The one door between the page and the sums. Everything crosses it as JSON."""

import json

from . import forecast, match, rates, records, split, stock
from .tables import DeskError, read_table


def _split(sent, data):
    return split.best_split(sent["need"], sent["suppliers"], sent["current"])


def _watch(sent, data):
    return rates.watch(rates.read_rates(sent["reply"]), sent["home"], sent["deals"], sent["limit"])


ACTIONS = {
    "records": lambda sent, data: records.check_records(read_table(data)),
    "document": lambda sent, data: match.read_document(data, sent.get("text")),
    "match": lambda sent, data: match.match(**sent),
    "split": _split,
    "try_split": lambda sent, data: split.evaluate(sent["need"], sent["suppliers"], sent["shares"]),
    "sales": lambda sent, data: forecast.read_sales(read_table(data)),
    "forecast": lambda sent, data: forecast.compare(**sent),
    "watch": _watch,
    "stock": lambda sent, data: stock.read_stock(read_table(data)),
    "differences": lambda sent, data: stock.differences(sent["items"]),
}


def call(action, sent, data=None):
    try:
        return json.dumps({"result": ACTIONS[action](json.loads(sent), data)})
    except DeskError as error:
        return json.dumps({"error": str(error)})
