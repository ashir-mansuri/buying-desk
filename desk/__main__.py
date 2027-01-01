"""Use the record check from a terminal, or run the daily exchange rate check.

python -m desk records export.xlsx
python -m desk rates watch.json"""

import json
import sys
from pathlib import Path

from .rates import fetch, moved
from .records import check_records
from .tables import DeskError, read_table


def records(path):
    report = check_records(read_table(Path(path).read_bytes()))
    print(f"{report['rows']} {report['kind']} records, {report['touched']} need attention")

    for group in report["groups"]:
        print(f"\n{group['title']} ({len(group['findings'])})")

        for finding in group["findings"]:
            print(f"  {', '.join(finding['ids'])}: {finding['detail']}")


def rates(path):
    """Print a note only when a currency moved past the limit, so the workflow knows whether to open an issue."""
    settings = json.loads(Path(path).read_text(encoding="utf-8"))
    start, today, changes = moved(fetch(), settings["home"], settings["currencies"], settings["limit_percent"])

    if changes:
        print(f"Since {start}, against {settings['home']} (Bank of Canada rates, {today}):\n")

        for code, change in changes.items():
            print(f"- **{code}** {'up' if change > 0 else 'down'} {abs(change):.1f}%")

        print("\nOpen Rate watch in Buying Desk to see what this does to your prices.")


if __name__ == "__main__":
    commands = {"records": records, "rates": rates}

    if len(sys.argv) != 3 or sys.argv[1] not in commands:
        sys.exit(__doc__)

    try:
        commands[sys.argv[1]](sys.argv[2])
    except (DeskError, OSError) as error:
        sys.exit(str(error))
