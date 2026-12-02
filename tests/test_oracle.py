import unittest

from ohp.oracle import catalog, predict


class OracleTests(unittest.TestCase):
    def setUp(self):
        self.input = {
            "firstName": "Иван",
            "lastName": "Иванов",
            "birthDate": "2006-03-14",
            "examDate": "2026-11-23",
            "labNumber": 4,
        }

    def test_existing_protocol(self):
        result = predict(self.input)
        self.assertEqual((result["percent"], result["ticket"]), (36, "9EDAC8ED"))
        self.assertEqual(
            result, predict(dict(self.input, firstName=" ИВАН ", labNumber="04"))
        )

    def test_curated_catalog(self):
        questions = catalog("questions.json")
        self.assertEqual(len({q["id"] for q in questions}), 500)
        self.assertTrue(all(q["references"] and q["answer"] for q in questions))

    def test_special_profiles_and_invalid_date(self):
        self.assertTrue(predict(dict(self.input, firstName="Matvei"))["isMatvey"])
        self.assertEqual(
            predict(
                dict(
                    self.input,
                    firstName="Сергей",
                    lastName="Влад",
                    birthDate="1998-07-03",
                )
            )["code"],
            "GOD_OF_CPP",
        )
        with self.assertRaises(ValueError):
            predict(dict(self.input, examDate="2025-02-29"))
