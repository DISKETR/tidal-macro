"""Company metadata only, never a capability claim about financial metric units."""

from pathlib import Path
import tempfile
import unittest

import httpx

from backend.config import Settings
from backend.providers import Providers


class CompanyProfile(unittest.IsolatedAsyncioTestCase):
    async def get_profile(self, payload):
        with tempfile.TemporaryDirectory() as tmp:
            settings = Settings(Path(tmp) / "book.sqlite", finnhub="fixture")

            async def upstream(request):
                self.assertEqual(
                    (request.url.host, request.url.path, request.url.params["symbol"]),
                    ("finnhub.io", "/api/v1/stock/profile2", "MU"),
                )
                return httpx.Response(200, json=payload)

            provider = Providers(settings, transport=httpx.MockTransport(upstream))
            try:
                return await provider.profile("MU")
            finally:
                await provider.close()

    async def test_reporting_currency_preserved_but_unproven_cap_fields_not_emitted(
        self,
    ):
        reported = {
            "ticker": "MU",
            "currency": "CAD",
            "exchange": "NASDAQ",
            "name": "Fixture Company",
            "country": "CA",
            "finnhubIndustry": "Semiconductors",
        }
        data = await self.get_profile(
            dict(
                reported,
                marketCapitalization=54321.12,
                marketCapUnit="millions",
                marketCapCurrency="USD",
            )
        )
        self.assertEqual(
            data, {"symbol": "MU", "source": "finnhub", "profile": reported}
        )

    async def test_missing_or_null_measurement_does_not_create_unit_or_currency(self):
        for extra in (
            {},
            {"marketCapitalization": None},
            {"marketCapitalization": 0},
            {"marketCapitalization": "999999"},
        ):
            with self.subTest(extra=extra):
                data = await self.get_profile(
                    {"ticker": "MU", "name": "Fixture", **extra}
                )
                self.assertEqual(data["profile"], {"ticker": "MU", "name": "Fixture"})

    async def test_mismatched_ticker_remains_missing(self):
        data = await self.get_profile(
            {
                "ticker": "SNDK",
                "name": "Not requested",
                "currency": "USD",
                "marketCapitalization": 100,
            }
        )
        self.assertEqual(data, {"symbol": "MU", "source": "finnhub", "profile": None})
