"""Offline publisher replay. Never access local settings, HTTP, Git or deployed files."""
import copy
import datetime as dt
from email.message import Message
import gzip
import importlib.util
import json
from pathlib import Path
import unittest
from unittest.mock import MagicMock, Mock, patch


ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("publish_stock_extended", ROOT / "scripts/publish-stock-extended.py")
pub = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pub)
NOW = dt.datetime(2025, 3, 14, 18, tzinfo=dt.timezone.utc)
ROLLOVER = NOW.replace(hour=0)  # 20:00 New York, on the preceding calendar date
MINUTE = dt.timedelta(minutes=1)
A, B = "AAPL", "NVDA"


def dates():
    days = [dt.date(2025, 3, 1) + dt.timedelta(days=i) for i in range(24)]
    return [dict(date=str(d), open="09:30", close="16:00") for d in days if d.weekday() < 5]


def plans(now=NOW):
    return pub.layouts(Mock(return_value=dates()), now)


def bar(t, **kw):
    return {**dict(t=t, o=10, h=13, l=9, c=12, v=100), **kw}


def provider(kind, **params):
    if kind == "calendar":
        return dates()
    if kind == "snapshots":
        return {}
    if kind != "bars":
        raise AssertionError(kind)
    return {"bars": {s: [bar(params["start"])] for s in pub.SYMBOLS}}


def response(status=200, body=b'{"bars":{}}', mime="application/json"):
    headers = Message()
    headers["Content-Type"] = mime
    return Mock(status=status, headers=headers, read=Mock(return_value=body))


class Offline(unittest.TestCase):
    def setUp(self):
        self.credentials = self.stub(pub, "headers", return_value={"X-Offline": "fixture"})
        self.https = self.stub(pub.http.client, "HTTPSConnection", side_effect=AssertionError("HTTP disabled"))
        self.git = self.stub(pub, "git", side_effect=AssertionError("Git disabled"))
        self.save = self.stub(pub.feed, "save", side_effect=AssertionError("file writes disabled"))
        self.sleep = self.stub(pub.time, "sleep")

    def stub(self, target, key, **kwargs):
        replacement = patch.object(target, key, **kwargs)
        self.addCleanup(replacement.stop)
        return replacement.start()

    def connections(self, *answers):
        clients = []
        for reply in answers:
            conn = Mock()
            if isinstance(reply, BaseException):
                conn.getresponse.side_effect = reply
            else:
                conn.getresponse.return_value = reply
            clients.append(conn)
        self.https.side_effect = clients
        return clients


class Transport(Offline):
    def test_bounded_retry_and_request_destination(self):
        for failure in (OSError("offline"), pub.http.client.IncompleteRead(b""), response(503), response(429)):
            with self.subTest(failure=failure):
                self.sleep.reset_mock()
                first, last = self.connections(failure, response())
                self.assertEqual(pub.client()("bars", symbols="AAPL,NVDA", feed="sip"), {"bars": {}})
                self.sleep.assert_called_once()
                self.assertEqual(self.https.call_args.args[0], "data.alpaca.markets")
                self.assertEqual(first.request.call_args, last.request.call_args)
                method, url = last.request.call_args.args
                self.assertEqual(method, "GET")
                self.assertTrue(url.startswith("/v2/stocks/bars?"))
                self.assertIn("symbols=AAPL%2CNVDA", url)
                self.assertNotIn("fixture", url)
                headers = last.request.call_args.kwargs["headers"]
                self.assertEqual(headers["X-Offline"], "fixture")
                self.assertEqual(headers["Accept-Encoding"], "gzip")
                for conn in (first, last):
                    conn.close.assert_called_once()

    def test_refusals_are_not_temporary_and_redirects_are_not_followed(self):
        for status in (401, 403, 302, 400):
            conn, = self.connections(response(status))
            with self.subTest(status=status), self.assertRaises(pub.Denied if status in (401, 403) else ValueError):
                pub.client()("calendar")
            conn.close.assert_called_once()
        self.sleep.assert_not_called()
        for status in (429, 503):
            self.connections(response(status), response(status))
            with self.assertRaises(OSError):
                pub.client()("bars")

    def test_rejects_oversize_wrong_mime_and_duplicate_keys(self):
        for reply in (response(body=b" " * 2_500_001), response(mime="text/html"),
                      response(body=b'{"bars": {"AAPL":[],"AAPL":[]}}'), response(body=b"not JSON")):
            self.connections(reply)
            with self.assertRaises(ValueError):
                pub.client()("bars")

    def test_gzip_is_decoded_with_the_same_json_and_size_limits(self):
        def compressed(data):
            reply = response(body=gzip.compress(data))
            reply.headers["Content-Encoding"] = "gzip"
            return reply

        self.connections(compressed(b'{"bars":{"AAPL":[]}}'))
        self.assertEqual(pub.client()("bars"), {"bars": {A: []}})
        for body in (b'{"bars":{}, "bars":{}}', b" " * 2_500_001 + b"{}"):
            self.connections(compressed(body))
            with self.assertRaises(ValueError):
                pub.client()("bars")


class SourceWindows(Offline):
    def test_later_pages_cannot_change_source_or_adjustment(self):
        first = {"bars": {A: [bar("a")]}, "next_page_token": "page2"}
        for patch in (dict(feed="iex"), dict(timeframe="5Min"), dict(isMock=True),
                      dict(adjustment="all"), dict(isPartial=True), dict(symbol=B)):
            bad = {**patch, "bars": {A: [bar("b")]}}
            with self.subTest(patch=patch), self.assertRaises(ValueError):
                pub.minute_bars(Mock(side_effect=[first, bad]), "sip", ROLLOVER, NOW)

    def test_immutable_universe_and_entire_minute_range_paginated(self):
        self.assertEqual(len(set(pub.SYMBOLS)), 29)
        self.assertEqual(pub.SYMBOLS, pub.feed.SYMBOLS)
        self.assertEqual(set(pub.FILES), {s + ext for s in pub.SYMBOLS for ext in (".json", ".previous.json")})
        self.assertEqual(pub.REF, "refs/heads/public-sessions-v1")
        get = Mock(side_effect=[{"bars": {A: [bar("a")]}, "next_page_token": "next"},
                                {"bars": {A: [bar("b")], B: [bar("c")]}, "next_page_token": None}])
        rows = pub.minute_bars(get, "boats", ROLLOVER, ROLLOVER + 10 * MINUTE)
        self.assertEqual([x["t"] for x in rows[A]], ["a", "b"])
        self.assertEqual(rows[B], [bar("c")])
        self.assertEqual(rows["MU"], [])
        self.assertEqual(set(rows), set(pub.SYMBOLS))
        first, second = get.call_args_list
        self.assertEqual(first.args, ("bars",))
        self.assertEqual(first.kwargs["symbols"], ",".join(pub.SYMBOLS))
        self.assertEqual(first.kwargs["start"], "2025-03-14T00:00:00Z")
        self.assertEqual(first.kwargs["end"], "2025-03-14T00:09:59Z")
        self.assertEqual(first.kwargs["adjustment"], "raw")
        self.assertEqual(first.kwargs["feed"], "boats")
        self.assertEqual(first.kwargs["timeframe"], "1Min")
        self.assertEqual(second.kwargs, {**first.kwargs, "page_token": "next"})
        for source, frame in (("iex", "1Min"), ("sip", "1Week")):
            with self.assertRaises(ValueError):
                pub.minute_bars(get, source, ROLLOVER, NOW, frame)
        self.assertTrue(all(v == [] for v in pub.minute_bars(get, "sip", NOW, NOW).values()))
        self.assertEqual(get.call_count, 2)

    def test_pagination_fails_closed_without_returning_prior_pages(self):
        first = {"bars": {A: [bar("a")]}, "next_page_token": "next"}
        for invalid in (first, {}, {"bars": [], "error": "bad"}, {"bars": {A: {}}},
                        {"bars": {"UNLISTED": []}}, {"bars": {A: [None] * 1440}},
                        {"bars": {}, "next_page_token": ""}, {"bars": {}, "next_page_token": 1},
                        {"bars": {}, "next_page_token": "x" * 2049}):
            with self.subTest(keys=list(invalid)), self.assertRaises(ValueError):
                pub.minute_bars(Mock(side_effect=[first, invalid]), "sip", ROLLOVER, NOW)
        pages = Mock(side_effect=[{"bars": {}, "next_page_token": str(n)} for n in range(10)])
        with self.assertRaises(ValueError):
            pub.minute_bars(pages, "sip", ROLLOVER, NOW)
        self.assertEqual(pages.call_count, 10)
        with self.assertRaises(OSError):
            pub.minute_bars(Mock(side_effect=[first, OSError()]), "boats", ROLLOVER, NOW)
        denied = pub.minute_bars(Mock(side_effect=[first, pub.Denied()]), "boats", ROLLOVER, NOW)
        self.assertEqual(denied, dict.fromkeys(pub.SYMBOLS))

    def test_previous_close_is_only_the_prior_sip_daily_bar(self):
        current = plans()[-1]
        stamp = "2025-03-13T04:00:00Z"
        good = bar(stamp)
        get = Mock(return_value={"bars": {A: [good], B: [good, good]}})
        self.assertEqual(pub.baselines(get, current), {A: 12})
        self.assertEqual(get.call_args.kwargs["start"], stamp)
        self.assertEqual(get.call_args.kwargs["end"], "2025-03-14T03:59:59Z")
        self.assertEqual(get.call_args.kwargs["timeframe"], "1Day")
        self.assertEqual(get.call_args.kwargs["feed"], "sip")
        for change in (dict(t="2025-03-13T05:00:00Z"), dict(S=B), dict(symbol=B), dict(feed="boats"),
                       dict(source="other"), dict(timeframe="1Min"), dict(adjustment="split"),
                       dict(isMock=True), dict(error="provider_error"), dict(invalidateQuote=True),
                       dict(tradeUpdate="canceled"), dict(c=0), dict(c=True), dict(c=14), dict(o=14),
                       dict(v=-1), dict(v=1.5), dict(v=False)):
            data = {"bars": {A: [{**good, **change}], B: [good]}}
            with self.subTest(change=change):
                self.assertEqual(pub.baselines(Mock(return_value=data), current), {B: 12})
        for field in ("o", "h", "l", "c", "v"):
            data = {"bars": {A: [{k: v for k, v in good.items() if k != field}]}}
            self.assertEqual(pub.baselines(Mock(return_value=data), current), {})
        self.assertEqual(pub.baselines(Mock(return_value={"bars": {}}), current), {})
        self.assertEqual(pub.baselines(Mock(side_effect=pub.Denied), current), {})
        # Monday after the DST transition still uses Friday's EST midnight.
        monday = plans(dt.datetime(2025, 3, 10, 1, tzinfo=dt.timezone.utc))[-1]
        get = Mock(return_value={"bars": {A: [bar("2025-03-07T05:00:00Z")]}})
        self.assertEqual(pub.baselines(get, monday), {A: 12})
        self.assertEqual(get.call_args.kwargs["start"], "2025-03-07T05:00:00Z")

    def test_snapshot_bid_ask_only_overnight_and_never_as_bars_or_close(self):
        layout = plans(ROLLOVER + 30 * MINUTE)[-1]
        q = dict(t="2025-03-14T00:28:00.000001Z", bp=99, ap=101)
        get = Mock(return_value={A: {"latestQuote": q, "latestTrade": {"p": 999}}})
        self.assertEqual(pub.references(get, layout).get(A), q)
        self.assertEqual(get.call_args.args, ("snapshots",))
        self.assertEqual(get.call_args.kwargs["feed"], "overnight")
        get.reset_mock()
        self.assertEqual(pub.references(get, plans(ROLLOVER + 480 * MINUTE)[-1]), {})
        get.assert_not_called()
        for change in (dict(S=B), dict(symbol=B), dict(feed="sip"), dict(source="other"),
                       dict(invalidateQuote=True), dict(isMock=True), dict(error="private")):
            with self.subTest(change=change):
                result = pub.references(Mock(return_value={A: dict(change, latestQuote=q)}), layout)
                self.assertIsNone(result.get(A))
        for error in (pub.Denied(), OSError(), ValueError()):
            self.assertEqual(pub.references(Mock(side_effect=error), layout), {})

        def offline(kind, **kwargs):
            if kind == "snapshots":
                return {A: {"latestQuote": q, "latestTrade": {"p": 999}}}
            return {"bars": {}}
        day = pub.collect_day(offline, layout)[A]
        self.assertEqual(day["reference"], dict(time="2025-03-14T00:28:00.000Z", bid=99, ask=101))
        self.assertIsNone(day["previousClose"])
        self.assertTrue(all(v == [] for v in day["sessions"].values()))


class SessionArchive(Offline):
    def test_calendar_omission_cannot_reassign_verified_closes(self):
        prior = pub.collect(provider, plans(), {})
        for missing in ["2025-03-13", "2025-03-11"]:
            calendar = [d for d in dates() if d["date"] != missing]
            changed = pub.layouts(Mock(return_value=calendar), NOW + MINUTE)
            with self.subTest(missing=missing), self.assertRaises(ValueError):
                pub.collect(provider, changed, prior)

    def test_reference_monotonicity_is_per_symbol_and_per_exchange_date(self):
        def quote(at, bid):
            return dict(t=at.isoformat(timespec="milliseconds").replace("+00:00", "Z"), bp=bid, ap=bid + 1)
        t = ROLLOVER + 120 * MINUTE
        a, b = A + ".json", B + ".json"
        initial = {A: quote(t - 2 * MINUTE, 120), B: quote(t - 45 * MINUTE, 210)}
        prior = pub.collect(provider, plans(t), {}, quotes=initial)
        old = prior[a]["reference"]
        self.assertEqual((old["bid"], old["ask"]), (120, 121))
        for moment in (t - 22 * MINUTE, t - 2 * MINUTE):
            delayed = {A: quote(moment, 90), B: quote(t - 22 * MINUTE, 215)}
            result = pub.collect(provider, plans(t + 5 * MINUTE), prior, quotes=delayed)
            self.assertEqual(pub.verify_file(a, result[a])["reference"], old)
            self.assertEqual(result[b]["reference"]["bid"], 215)
            self.assertGreater(result[a]["through"], prior[a]["through"])
        after = pub.collect(provider, plans(t + 5 * MINUTE), prior, quotes={A: quote(t, 91)})
        self.assertEqual(after[a]["reference"]["bid"], 91)
        revoked_at = t + 6 * MINUTE
        revoked = pub.collect(provider, plans(revoked_at), after, quotes={})
        self.assertIsNone(revoked[a]["reference"])
        for delta in (-1, 0, 1):
            candidate = {A: quote(revoked_at + dt.timedelta(milliseconds=delta), 92)}
            recovered = pub.collect(provider, plans(revoked_at + MINUTE), revoked, quotes=candidate)
            self.assertEqual(recovered[a]["reference"] is not None, delta > 0)
        next_night = t + dt.timedelta(days=3)
        today = pub.collect(provider, plans(next_night), revoked, quotes={A: quote(next_night - MINUTE, 88)})
        self.assertEqual(today[a]["tradeDate"], "2025-03-17")
        self.assertEqual(today[a]["reference"]["bid"], 88)
        self.assertTrue(all(row["reference"] is None for row in today[A + ".previous.json"]))

    def test_five_dates_follow_the_calendar_across_rollover_and_weekend(self):
        before = plans(ROLLOVER - dt.timedelta(milliseconds=1))
        after = plans(ROLLOVER)
        self.assertEqual([d["tradeDate"] for d in before], ["2025-03-07", "2025-03-10", "2025-03-11",
                                                            "2025-03-12", "2025-03-13"])
        self.assertEqual([d["tradeDate"] for d in after], ["2025-03-10", "2025-03-11", "2025-03-12",
                                                           "2025-03-13", "2025-03-14"])
        self.assertEqual(after[-1]["through"], after[-1]["nightStart"])
        self.assertEqual(after[-2]["through"], "2025-03-13T23:44:00.000Z")
        self.assertEqual(plans(ROLLOVER + 15 * MINUTE)[-2]["through"], "2025-03-13T23:59:00.000Z")
        self.assertEqual(plans(ROLLOVER + 16 * MINUTE)[-2]["through"], after[-2]["end"])
        self.assertEqual(plans(ROLLOVER + dt.timedelta(days=2, hours=23))[-1]["tradeDate"], "2025-03-14")
        self.assertEqual(plans(ROLLOVER + dt.timedelta(days=3))[-1]["tradeDate"], "2025-03-17")
        with self.assertRaises(ValueError):
            pub.layouts(Mock(return_value=dates()[:5]), NOW)

    def test_prior_tail_refresh_then_cache_reuse_and_forced_recollection(self):
        schedule = plans(ROLLOVER)
        result = pub.collect(provider, schedule, {})
        self.assertEqual(set(result), set(pub.FILES))
        self.assertTrue(all(len(result[s + ".previous.json"]) == 4 for s in pub.SYMBOLS))
        snapshots = result[A + ".previous.json"]
        self.assertNotEqual(snapshots[-1]["through"], snapshots[-1]["end"])
        calls = self.stub(pub, "collect_day", wraps=pub.collect_day)
        day = ROLLOVER + 16 * MINUTE
        refreshed = pub.collect(provider, plans(day), result)
        self.assertEqual(calls.call_count, 5)
        self.assertEqual(refreshed[A + ".previous.json"][-1]["through"], snapshots[-1]["end"])
        calls.reset_mock()
        reused = pub.collect(provider, plans(day + MINUTE), refreshed)
        self.assertEqual(calls.call_count, 1)
        self.assertEqual(reused[A + ".previous.json"], refreshed[A + ".previous.json"])
        self.assertGreater(reused[A + ".json"]["generatedAt"], refreshed[A + ".json"]["generatedAt"])
        calls.reset_mock()
        pub.collect(provider, plans(day + 2 * MINUTE), reused, refresh=True)
        self.assertEqual(calls.call_count, 5)

    def test_every_symbol_and_all_previous_dates_are_checked_before_cache_reuse(self):
        history = pub.collect(provider, plans(), {})
        archive = B + ".previous.json"
        for change in ("missing", "calendar"):
            stale = copy.deepcopy(history)
            if change == "missing":
                stale[archive][2]["sessions"]["regular"] = None
            else:
                stale[archive][1]["open"] = "2025-03-11T14:30:00.000Z"
            with self.subTest(change=change):
                current = pub.collect(provider, plans(NOW + MINUTE), stale)
                self.assertNotEqual(current[archive], stale[archive])
                self.assertEqual(current[archive][1]["open"], history[archive][1]["open"])
                self.assertIsNotNone(current[archive][2]["sessions"]["regular"])
        with self.assertRaises(ValueError):
            pub.collect(provider, plans(NOW - MINUTE), history)

    def test_feed_denial_withdraws_only_its_sessions_in_current_and_history(self):
        history = pub.collect(provider, plans(), {})
        for feed in ("boats", "sip"):
            def denied(kind, **params):
                if params.get("feed") == feed:
                    raise pub.Denied()
                return provider(kind, **params)
            current = pub.collect(denied, plans(NOW + MINUTE), history)
            for row in [current[A + ".json"], *current[A + ".previous.json"]]:
                self.assertEqual(row["previousClose"] is None, feed == "sip")
                self.assertEqual(row["sessions"]["overnight"] is None, feed == "boats")
                for phase in ("pre", "regular", "post"):
                    self.assertEqual(row["sessions"][phase] is None, feed == "sip")
        with self.assertRaises(OSError):
            pub.collect(Mock(side_effect=OSError()), plans(NOW + MINUTE), history)

    def test_overnight_daily_refusal_withdraws_otherwise_reusable_sip_archive(self):
        # At 20:30 ET no SIP minute has been requested yet. Its previous
        # daily close is the only current source of a SIP denial signal.
        now = ROLLOVER + 30 * MINUTE
        prior = pub.collect(provider, plans(now), {})
        before = copy.deepcopy(prior)
        denied_calls = []

        def get(kind, **params):
            if (params.get("timeframe") == "1Day" and params.get("start") == "2025-03-13T04:00:00Z"):
                denied_calls.append(kind)
                raise pub.Denied()
            return provider(kind, **params)

        result = pub.collect(get, plans(now + MINUTE), prior)
        self.assertEqual(denied_calls, ["bars"])
        self.assertEqual(prior, before)
        for symbol in pub.SYMBOLS:
            for row in [result[symbol + ".json"], *result[symbol + ".previous.json"]]:
                self.assertIsNone(row["previousClose"])
                self.assertIsNotNone(row["sessions"]["overnight"])
                for phase in ("pre", "regular", "post"):
                    self.assertIsNone(row["sessions"][phase])

    def test_single_denial_during_history_refresh_blocks_its_source_across_bundle(self):
        schedule = plans()
        for feed, boundary in (("boats", "nightStart"), ("sip", "preStart")):
            denied_start = pub.utc(pub.feed.stamp(schedule[1][boundary]))
            denied_calls = []

            def get(kind, **params):
                if (params.get("timeframe") == "1Min" and params.get("feed") == feed
                        and params.get("start") == denied_start):
                    denied_calls.append(kind)
                    raise pub.Denied()
                return provider(kind, **params)

            result = pub.collect(get, schedule, {}, refresh=True)
            self.assertEqual(denied_calls, ["bars"])
            for row in [result[B + ".json"], *result[B + ".previous.json"]]:
                with self.subTest(feed=feed, day=row["tradeDate"]):
                    self.assertEqual(row["previousClose"] is None, feed == "sip")
                    self.assertEqual(row["sessions"]["overnight"] is None, feed == "boats")
                    for phase in ("pre", "regular", "post"):
                        self.assertEqual(row["sessions"][phase] is None, feed == "sip")

    def test_five_date_documents_cannot_mix_symbols_references_or_gaps(self):
        result = pub.collect(provider, plans(), {})
        name, key = A + ".json", A + ".previous.json"
        current, older = result[name], result[key]
        self.assertEqual(pub.verify_file(name, current), current)
        self.assertEqual(pub.verify_file(key, older), older)
        with self.assertRaises(ValueError):
            pub.verify_file(name, result[B + ".json"])
        for invalid in (older[:3], older[::-1], [older[0]] * 4, [*older[:-1], result[B + ".previous.json"][-1]],
                        [{**older[0], "reference": dict(time=older[0]["nightStart"], bid=1, ask=2)}, *older[1:]]):
            with self.assertRaises(ValueError):
                pub.verify_file(key, invalid)

    def test_daily_volume_must_remain_a_safe_integer_across_sessions(self):
        day = pub.collect_day(provider, plans()[-1])[A]
        night = day["sessions"]["overnight"][0]
        pre = day["sessions"]["pre"][0]
        night["volume"], pre["volume"] = 2**53 - 2, 1
        self.assertEqual(pub.verify_file("AAPL.json", day), day)
        pre["volume"] = 2
        with self.assertRaises(ValueError):
            pub.verify_file("AAPL.json", day)


class BlobContract(Offline):
    @staticmethod
    def listing(items):
        return b"".join(f"100644 blob blob{i} 100\t{name}\0".encode() for i, name in enumerate(items))

    def test_exact_tree_file_modes_size_and_duplicate_or_private_fields(self):
        items = pub.collect(provider, plans(), {})
        listing = self.listing(items)
        blobs = [json.dumps(doc).encode() for doc in items.values()]
        self.git.side_effect = [listing, *blobs]
        self.assertEqual(pub.read_tree("old", NOW), items)
        first = listing.split(b"\0", 1)[0] + b"\0"
        for invalid in (b"", listing + first, listing.replace(b"100644", b"120000", 1),
                        listing.replace(b" 100\t", b" 0\t", 1),
                        listing.replace(b" 100\t", b" 1048577\t", 1),
                        listing.replace(b"AAPL.json", b"../unexpected", 1)):
            self.git.side_effect = [invalid]
            with self.assertRaises(ValueError):
                pub.read_tree("old", NOW)
        for malformed in (b'{"version":1,"version":1}', b'{"private":"extra"}',
                          json.dumps(dict(next(iter(items.values())), internal="private")).encode()):
            self.git.side_effect = [listing, malformed]
            with self.assertRaises(ValueError):
                pub.read_tree("old", NOW)
        self.git.side_effect = [listing, *blobs]
        with self.assertRaises(ValueError):
            pub.read_tree("old", NOW - MINUTE)

    def test_uploaded_tree_is_checked_before_fixed_ref_push(self):
        items = pub.collect(provider, plans(), {})
        self.save.side_effect = None
        self.git.side_effect = [b"", b"", b"tree", self.listing(items),
                                *(json.dumps(doc).encode() for doc in items.values()), b"commit", b"", b""]
        pub.upload(Path("mock-only"), "parent", items, NOW)
        self.assertEqual(self.save.call_count, 58)
        self.assertEqual(set(self.git.call_args_list[1].args[2:]), set(pub.FILES))
        self.assertEqual(self.git.call_args_list[-3].args[:4], ("commit-tree", "tree", "-p", "parent"))
        self.assertEqual(self.git.call_args.args[0], "push")
        self.assertEqual(self.git.call_args.args[-1], pub.REF + ":" + pub.REF)
        self.git.reset_mock()
        self.git.side_effect = [b"", b"", b"tree", b"100644 blob x 100\tundeclared.json\0"]
        with self.assertRaises(ValueError):
            pub.upload(Path("mock-only"), "parent", items, NOW)
        self.assertNotIn("push", [c.args[0] for c in self.git.call_args_list])

    def test_previous_ref_accepts_only_the_dedicated_branch(self):
        self.git.side_effect = [b""]
        self.assertEqual(pub.previous(NOW), (None, {}))
        self.git.side_effect = [b"0" * 40 + b" refs/heads/main\n"]
        with self.assertRaises(ValueError):
            pub.previous(NOW)
        self.git.side_effect = [b"bad refs/heads/public-sessions-v1\n"]
        with self.assertRaises(ValueError):
            pub.previous(NOW)

    def test_closed_date_marker_skips_fetch_but_force_bypasses_it_and_failures_do_not_advance_it(self):
        closed = NOW + dt.timedelta(hours=7)
        schedule = plans(closed)
        day = schedule[-1]
        self.assertEqual(day["through"], day["end"])
        root, folder, mark, gitdir = (MagicMock() for _ in range(4))
        root.__truediv__.side_effect = {"snapshot": folder, "last-run.json": mark}.__getitem__
        folder.__truediv__.return_value = gitdir
        folder.is_symlink.return_value = gitdir.is_symlink.return_value = False
        gitdir.exists.return_value = gitdir.is_dir.return_value = True
        folder.iterdir.return_value = []
        mark.is_file.return_value = True
        mark.read_text.return_value = json.dumps(day["tradeDate"])
        self.git.side_effect = None
        self.git.return_value = pub.REF.encode()
        self.stub(pub, "ROOT", new=root)
        self.stub(pub, "client", return_value=provider)
        self.stub(pub, "layouts", return_value=schedule)
        previous = self.stub(pub, "previous", return_value=(None, {}))
        collect = self.stub(pub, "collect", return_value=pub.collect(provider, schedule, {}))
        upload = self.stub(pub, "upload", side_effect=OSError("simulated failure"))
        self.assertEqual(pub.publish(closed), "closed")
        previous.assert_not_called()
        with self.assertRaises(OSError):
            pub.publish(closed, force=True)
        self.assertTrue(collect.call_args.kwargs["refresh"])
        self.save.assert_not_called()
        upload.side_effect = self.save.side_effect = None
        self.assertEqual(pub.publish(closed, force=True), "published")
        self.save.assert_called_once_with(mark, day["tradeDate"])
        self.save.reset_mock()
        collect.return_value[B + ".previous.json"][2]["sessions"]["post"] = None
        self.assertEqual(pub.publish(closed, force=True), "published")
        self.save.assert_called_once_with(mark, None)


if __name__ == "__main__":
    unittest.main()
