"""Run with: python3 -m unittest discover -s test"""

import io
import json
import math
import sys
import unittest
import zipfile
from pathlib import Path

ROOT = Path(__file__).parent.parent
sys.path.insert(0, str(ROOT))

from desk import api, forecast, match, rates, records, split, stock
from desk.boost import fit_trees, predict
from desk.tables import DeskError, read_table, to_number, uses_decimal_comma


def table(text):
    return read_table(text.encode())


def checks(report):
    return {group["check"]: [finding["ids"] for finding in group["findings"]] for group in report["groups"]}


class Tables(unittest.TestCase):
    def test_finds_the_header_and_the_delimiter(self):
        rows = table("Stock list 01.01.2027;;\n\nMATNR;MAKTX;MEINS\n100;Bolt;PC\n;;\n200;Nut;PC\n")
        self.assertEqual([(row["MATNR"], row["_row"]) for row in rows], [("100", 4), ("200", 6)])

    def test_reads_other_encodings(self):
        self.assertEqual(read_table("LIFNR;NAME1\n1;Müller".encode("cp1252"))[0]["NAME1"], "Müller")
        self.assertEqual(read_table("LIFNR\tNAME1\n1\tMüller".encode("utf-16"))[0]["NAME1"], "Müller")

    def test_reads_excel_with_gaps(self):
        book = io.BytesIO()

        with zipfile.ZipFile(book, "w") as file:
            space = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
            file.writestr("xl/sharedStrings.xml", f"<sst {space}><si><t>Item</t></si><si><r><t>Qu</t></r><r><t>antity</t></r></si></sst>")
            file.writestr(
                "xl/worksheets/sheet1.xml",
                f'<worksheet {space}><sheetData><row><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row>'
                '<row><c r="A2" t="inlineStr"><is><t>Bolt</t></is></c><c r="C2"><v>5</v></c></row></sheetData></worksheet>',
            )

        row = read_table(book.getvalue())[0]
        self.assertEqual((row["Item"], row["Quantity"]), ("Bolt", "5"))

    def test_numbers(self):
        self.assertTrue(uses_decimal_comma(["1.234,56", "12,50"]))
        self.assertFalse(uses_decimal_comma(text for text in ["1,234.56", "12.50", "3,5", "7.25"]))
        self.assertEqual(to_number("1.234,56", True), 1234.56)
        self.assertEqual(to_number("€1,234.56"), 1234.56)
        self.assertEqual(to_number("12.50-"), -12.5)
        self.assertIsNone(to_number("n/a"))

    def test_says_what_is_wrong(self):
        for data in (b"", b"hello", b"PK\x03\x04broken"):
            with self.assertRaises(DeskError):
                read_table(data)


class Records(unittest.TestCase):
    def test_check_digits(self):
        self.assertTrue(records.barcode_ok("6291041500213"))  # the worked example GS1 publishes
        self.assertTrue(records.barcode_ok("96385074"))
        self.assertFalse(records.barcode_ok("6291041500218"))
        self.assertTrue(records.iban_ok("DE89370400440532013000"))
        self.assertFalse(records.iban_ok("DE88370400440532013000"))

    def test_same_item_written_differently(self):
        report = records.check_records(
            table(
                "MATNR,MAKTX,MATKL\n1,Hex bolt M8x40 zinc,F\n2,\"Bolt, hex M8 x 40 Zinc\",F\n3,Hex bolt M8x45 zinc,F\n"
                "4,Brake lever alloy left,B\n5,Brake lever alloy right,B\n6,Helmet city M grey,H\n7,Helmet city L grey,H\n"
            )
        )
        self.assertEqual(checks(report), {"same_item": [["1", "2"]]})

    def test_material_slips(self):
        found = checks(
            records.check_records(
                table(
                    "MATNR;MAKTX;DISMM;MINBE;EISBE;NTGEW;BRGEW;GEWEI;EAN11\n"
                    "1;Chain eleven;VB;;0;1,2;1,5;KG;6291041500213\n"
                    "2;Saddle brown;VB;10;20;1,8;1,5;KG;6291041500218\n"
                    "3;Pedal flat;ND;5;0;0;1,5;;6.29104E+12\n"
                )
            )
        )
        self.assertEqual(
            found,
            {
                "no_trigger": [["1"]],
                "late_trigger": [["2"]],
                "net_over_gross": [["2"]],
                "bad_barcode": [["2"]],
                "levels_ignored": [["3"]],
                "no_weight_unit": [["3"]],
                "broken_barcode": [["3"]],
            },
        )

    def test_vendors_need_more_than_a_similar_name(self):
        found = checks(
            records.check_records(
                table(
                    "LIFNR,NAME1,LAND1,ORT01,STCEG,IBAN\n"
                    "1,Northern Bearings Ltd,CA,Sudbury,RT100200300,111222333\n"
                    "2,Southern Bearings Ltd,CA,Sudbury,RT100200301,111222334\n"
                    "3,Northen Bearings Limited,CA,Sudbury,RT100200302,111222335\n"
                    "4,Müller & Söhne GmbH,DE,Kiel,DE 811.100.471,111222336\n"
                    "5,Keller AG,DE,Ulm,DE811100471,111222336\n"
                    "6,No Tax House,DE,Ulm,000000000,111222337\n"
                )
            )
        )
        self.assertEqual(found, {"same_vendor": [["1", "3"]], "tax_twice": [["4", "5"]], "bank_twice": [["4", "5"]], "no_tax": [["6"]]})

    def test_one_row_per_plant_or_company_is_normal(self):
        rows = "MATNR,WERKS,MAKTX,STPRS,VERPR\n1,100,Hex bolt zinc,0,2\n1,200,Hex bolt zinc,0,2\n2,100,Bolt hex zinc,3,0\n"
        self.assertEqual(checks(records.check_records(table(rows))), {"same_item": [["1", "2"]]})
        rows = "LIFNR,BUKRS,NAME1,LAND1\n7,10,Keller AG,DE\n7,20,Keller AG,DE\n"
        self.assertEqual(checks(records.check_records(table(rows))), {})

    def test_samples_load(self):
        for name, kind in (("materials", "material"), ("vendors", "vendor")):
            report = records.check_records(read_table((ROOT / f"samples/{name}.csv").read_bytes()))
            self.assertEqual(report["kind"], kind)
            self.assertGreater(report["touched"], 5)


class Match(unittest.TestCase):
    line = staticmethod(lambda item, quantity, price=None, unit="PC", name="": match._line(item, name, quantity, unit, price))

    def test_worked_example(self):
        # Ordered 100 at 12.50, 100 arrived, billed 110 at 12.80: pay 1,250 and query 158.
        result = match.match([self.line("A1", 100, 12.5)], [self.line("A1", 100)], [self.line("A1", 110, 12.8)])
        self.assertEqual((result["total"], result["query"], result["pay"]), (1408, 158, 1250))

    def test_small_price_change_passes(self):
        result = match.match([self.line("A1", 10, 100)], [self.line("A1", 10)], [self.line("A1", 10, 101)])
        self.assertEqual(result["query"], 0)
        self.assertEqual(match.match([self.line("A1", 10, 100)], [self.line("A1", 10)], [self.line("A1", 10, 101)], money_limit=5)["query"], 10)

    def test_part_deliveries_add_up_and_names_can_match(self):
        order = [self.line("A-1", 100, 2, name="Brake pads organic")]
        result = match.match(order, [self.line("a1", 60), self.line("A1", 40)], [self.line("", 100, 2, name="Organic brake pads")])
        self.assertEqual((len(result["lines"]), result["query"]), (1, 0))
        result = match.match([self.line("BL-L", 5, 2)], [self.line("BL-L", 5)], [self.line("", 5, 2, name="BL-L Brake lever left")])
        self.assertEqual((len(result["lines"]), result["query"]), (1, 0))

    def test_nothing_arrived_wrong_unit_not_ordered(self):
        order = [self.line("A1", 5, 10), self.line("B1", 5, 10)]
        result = match.match(order, [self.line("B1", 5)], [self.line("A1", 5, 10), self.line("B1", 5, 10, "BOX"), self.line("C1", 1, 7)])
        self.assertEqual((result["pay"], result["query"]), (0, 107))

    def test_an_invoice_without_prices_is_refused(self):
        with self.assertRaisesRegex(DeskError, "no price on the invoice"):
            match.match([self.line("A1", 1, 2)], [self.line("A1", 1)], [self.line("A1", 1)])

    def test_reads_text_from_a_pdf_or_photo(self):
        text = """Invoice 2027-0114 Date 04.01.2027
        10 BP-01 Brake pads organic 400 PC 4.45 1,780.00
        20 TY-28 Road tyre 700 x 28 50 EA 12.00 600.00
        30 NP-14 Spoke nipple 14G 2000 PC 12.50 250.00
        40 BD-160 Brake disc 160mm 120 PC 11.50 1,830.00
        Subtotal 3 PC 4,010.00
        VAT 19% 761.90"""
        lines = match.read_document(None, text)
        self.assertEqual(
            [(line["item"], line["name"], line["quantity"], line["price"], line["doubt"]) for line in lines],
            [
                ("BP-01", "Brake pads organic", 400, 4.45, False),
                ("TY-28", "Road tyre 700 x 28", 50, 12, False),
                ("NP-14", "Spoke nipple 14G", 2000, 0.125, False),  # quoted per 100
                ("BD-160", "Brake disc 160mm", 120, 11.5, True),  # 120 x 11.50 is not 1,830
            ],
        )

    def test_reads_german_numbers_and_delivery_notes(self):
        self.assertEqual(match.read_document(None, "BP-01 Bremsbelag 400 ST 4,45 1.780,00")[0]["price"], 4.45)
        note = match.read_document(None, "Delivery note 88 of 04.01.2027\nBP-01 Brake pads organic 400 PC")
        self.assertEqual([(line["item"], line["quantity"], line["price"]) for line in note], [("BP-01", 400, None)])


class Split(unittest.TestCase):
    need = dict(units=5200, swing=30, service=95, holding=20, order_cost=50, loss=10, together=10, boost=100, limit=0)
    near = dict(price=10, extra=0, lead=1, spread=0, minimum=0, capacity=10000, stop_chance=0, stop_weeks=0)
    far = dict(price=7, extra=1, lead=9, spread=1.5, minimum=0, capacity=10000, stop_chance=20, stop_weeks=20)

    def test_one_supplier_by_hand(self):
        cost = split.evaluate(self.need, [self.far, self.near], (100, 0))
        safety = 1.644854 * math.sqrt(9 * 30**2 + (100 * 1.5) ** 2)
        batch = math.sqrt(2 * 5200 * 50 / (8 * 0.2))
        cover = (safety + batch / 2) / 100
        self.assertAlmostEqual(cost["safety"], safety, places=2)
        self.assertAlmostEqual(cost["buy"], 41600)
        self.assertAlmostEqual(cost["stock"], 5200 / batch * 50 + (batch / 2 + 900 + safety) * 1.6, places=2)
        self.assertAlmostEqual(cost["risk"], 0.2 * (20 - cover) * 100 * 10, places=2)

    def test_best_is_the_cheapest_of_all_splits(self):
        suppliers = [self.near, self.far, self.near | {"price": 9, "capacity": 1500}]
        result = split.best_split(self.need, suppliers)
        every = [
            split.evaluate(self.need, suppliers, (a, b, 100 - a - b))["total"]
            for a in range(0, 101, 5)
            for b in range(0, 101 - a, 5)
            if 52 * (100 - a - b) <= 1500
        ]
        self.assertEqual(result["tried"], len(every))
        self.assertAlmostEqual(result["best"]["total"], min(every))

    def test_loss_limit_and_break_even(self):
        suppliers = [self.near, self.far]
        free = split.best_split(self.need, suppliers)
        capped = split.best_split(self.need | {"limit": free["best"]["worst"] / 2}, suppliers)
        self.assertLessEqual(capped["best"]["worst"], free["best"]["worst"] / 2)
        chance = capped["break_even"]["chance"]
        at = [self.near, self.far | {"stop_chance": chance}]
        self.assertAlmostEqual(
            split.evaluate(self.need, at, (0, 100))["total"], split.evaluate(self.need, at, capped["best"]["shares"])["total"], places=4
        )

    def test_not_enough_capacity(self):
        with self.assertRaises(DeskError):
            split.best_split(self.need, [self.near | {"capacity": 2000}, self.far | {"capacity": 2000}])


class Forecast(unittest.TestCase):
    def wave(self, weeks=140):
        return {
            "season": 52,
            "labels": [str(week) for week in range(weeks)],
            "history": {"A": [100 + 50 * math.sin(week * math.tau / 52) for week in range(weeks)]},
        }

    def test_repeating_sales_are_forecast_perfectly_from_last_year(self):
        result = forecast.compare(self.wave())
        season = next(method for method in result["methods"] if method["id"] == "season")
        self.assertAlmostEqual(season["error"], 0)
        self.assertAlmostEqual(season["cost"], 0, places=5)

    def test_no_forecast_sees_the_future(self):
        sales = self.wave()
        before = forecast.compare(sales)
        half = before["start"] + before["test"] // 2
        sales["history"]["A"][half:] = [9999.0] * (140 - half)
        after = forecast.compare(sales)
        known = before["test"] // 2 + 1  # the forecast made on the day of the change still uses only older sales

        for name in before["lines"]:
            self.assertEqual(before["lines"][name]["A"][:known], after["lines"][name]["A"][:known], name)

    def test_trees_learn_a_rule(self):
        rows = [[value % 10, value % 7] for value in range(200)]
        model = fit_trees(rows, [5.0 if one > 4 and two > 3 else 1.0 for one, two in rows])
        self.assertAlmostEqual(predict(model, [9, 6]), 5, delta=0.1)
        self.assertAlmostEqual(predict(model, [9, 0]), 1, delta=0.1)

    def test_nearly_equal_numbers_do_not_break_a_tree(self):
        fit_trees([[0.1 + 0.2]] * 10 + [[0.3]] * 10, [1.0] * 10 + [2.0] * 10)

    def test_days_become_weeks_and_gaps_become_zero(self):
        rows = table("Item,Date,Qty\nA,2026-01-05,2\nA,2026-01-06,3\nA,2026-01-07,1\nA,2026-01-26,4\n")
        self.assertEqual(forecast.read_sales(rows)["history"], {"A": [6, 0, 0, 4]})

    def test_one_way_of_writing_dates_per_file(self):
        american = forecast.read_sales(table("item,date,qty\nA,01/05/2026,1\nA,01/12/2026,2\nA,01/19/2026,3\n"))
        self.assertEqual((american["labels"], american["history"]["A"]), (["2026-01-05", "2026-01-12", "2026-01-19"], [1, 2, 3]))

        with self.assertRaisesRegex(DeskError, "dates"):
            forecast.read_sales(table("item,date,qty\nA,2026-01-05,1\nA,next week,2\n"))

    def test_short_history_is_refused(self):
        with self.assertRaisesRegex(DeskError, "at least"):
            forecast.compare(self.wave(60))


class Rates(unittest.TestCase):
    days = {"2026-12-30": {"INR": 0.016, "CAD": 1.0}, "2026-12-31": {"INR": 0.0168, "CAD": 1.0}}

    def test_supplier_and_currency_parts_add_up(self):
        deal = dict(name="Pads", currency="INR", agreed_on="2026-12-30", agreed_price=300, price_now=310, units=1000)
        result = rates.watch(self.days, "CAD", [deal])["deals"][0]
        self.assertAlmostEqual(result["supplier"], 0.16)
        self.assertAlmostEqual(result["currency_part"], 0.248)
        self.assertAlmostEqual(result["after"] - result["before"], result["supplier"] + result["currency_part"])
        self.assertTrue(result["alert"])

    def test_weekends_use_the_last_working_day(self):
        self.assertEqual(rates.rate_on(self.days, "2027-01-02", "INR", "CAD"), 0.0168)
        self.assertAlmostEqual(rates.rate_on(self.days, "2026-12-31", "CAD", "INR"), 1 / 0.0168)

        with self.assertRaises(DeskError):
            rates.rate_on(self.days, "2026-12-01", "INR", "CAD")

    def test_reply_and_daily_check(self):
        reply = {"observations": [{"d": "2026-12-31", "FXINRCAD": {"v": "0.01680"}}, {"d": "2026-12-30", "FXINRCAD": {"v": "0.01600"}}, {"d": "2026-12-29"}]}
        days = rates.read_rates(reply)
        self.assertEqual(days, self.days)
        self.assertEqual(list(rates.moved(days, "CAD", ["INR"], 2)[2]), ["INR"])
        self.assertEqual(rates.moved(days, "CAD", ["INR"], 6)[2], {})


class Stock(unittest.TestCase):
    def test_overs_and_unders_do_not_cancel(self):
        items = [
            {"code": "1", "book": 100, "counted": 90, "class": "C", "cost": 2},
            {"code": "2", "book": 100, "counted": 110, "class": "C", "cost": 2},
            {"code": "3", "book": 100, "counted": 96, "class": "C", "cost": 2},
            {"code": "4", "book": 400, "counted": 399, "class": "A", "cost": 2},
            {"code": "5", "book": 5, "class": "A", "cost": 2},
        ]
        result = stock.differences(items)
        self.assertEqual((result["accuracy"], result["net"], result["gross"], result["left"]), (0.25, -10, 50, 1))


class Door(unittest.TestCase):
    def test_problems_come_back_as_words(self):
        self.assertIn("error", json.loads(api.call("records", "{}", b"nothing here")))
        self.assertEqual(json.loads(api.call("stock", "{}", b"EAN,Qty\n96385074,3"))["result"][0]["book"], 3)


if __name__ == "__main__":
    unittest.main()
