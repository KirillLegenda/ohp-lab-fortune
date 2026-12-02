"""Collect a dated shortlist of links from editorially selected RSS feeds."""

import re
from datetime import UTC, date, datetime, time, timedelta
from email.utils import parsedate_to_datetime
from html.parser import HTMLParser
from http.client import HTTPException
from urllib.parse import parse_qsl, urlencode, urljoin, urlsplit, urlunsplit
from urllib.request import Request, urlopen
from xml.etree import ElementTree
from zoneinfo import ZoneInfo

MOSCOW = ZoneInfo("Europe/Moscow")
FEEDS = {
    "C++ Team Blog": "https://devblogs.microsoft.com/cppblog/feed/",
    "GitHub Changelog": "https://github.blog/changelog/feed/",
    "MIT News · AI": "https://news.mit.edu/rss/topic/artificial-intelligence2",
    "NASA Technology": "https://www.nasa.gov/technology/feed/",
}
MAX_FEED = 4 * 1024 * 1024


class PlainText(HTMLParser):
    def __init__(self):
        super().__init__()
        self.fragments = []

    def handle_data(self, data):
        self.fragments.append(data)


def plain(value, limit):
    parser = PlainText()
    parser.feed(value or "")
    parser.close()
    return " ".join(" ".join(parser.fragments).split())[:limit]


def articles(raw, source, start, end):
    xml = raw.decode("utf-8-sig")
    if "\x00" in xml or re.search(r"<!\s*(?:DOCTYPE|ENTITY)", xml, re.IGNORECASE):
        raise ValueError("Unexpected RSS markup")
    channel = ElementTree.fromstring(xml).find("channel")
    if channel is None:
        raise ValueError("Expected an RSS channel")
    for item in channel.findall("item"):
        try:
            published = parsedate_to_datetime(item.findtext("pubDate") or "")
            href = (item.findtext("link") or "").strip()
            if not href:
                continue
            link = urlsplit(urljoin(FEEDS[source], href))
            if (
                not published.tzinfo
                or not start <= published < end
                or link.scheme != "https"
                or not link.hostname
            ):
                continue
            query = [
                (k, v)
                for k, v in parse_qsl(link.query)
                if not k.lower().startswith("utm_")
            ]
            url = urlunsplit(
                (link.scheme, link.netloc.lower(), link.path, urlencode(query), "")
            )
        except (ValueError, TypeError, OverflowError):
            continue
        title = plain(item.findtext("title"), 250)
        if title:
            yield {
                "title": title,
                "source": source,
                "url": url,
                "published_at": published.astimezone(UTC).isoformat(),
                "excerpt": plain(item.findtext("description"), 300),
            }


def fetch_feed(url):
    req = Request(
        url,
        headers={
            "User-Agent": "OHP-NewsDigest/1.0",
            "Accept": "application/rss+xml, application/xml, text/xml",
        },
    )
    with urlopen(req, timeout=12) as response:
        raw = response.read(MAX_FEED + 1)
    if len(raw) > MAX_FEED:
        raise ValueError("RSS exceeds size limit")
    return raw


def daily_digest(edition: date | None = None, *, now=None, fetch=fetch_feed):
    now = (now or datetime.now(UTC)).astimezone(MOSCOW)
    latest = now.date() if now.hour >= 8 else now.date() - timedelta(days=1)
    edition = edition or latest
    if edition > latest:
        raise ValueError("Выпуск доступен после 08:00 МСК.")
    end = datetime.combine(edition, time(8), MOSCOW)
    start = end - timedelta(days=1)
    selected, unavailable = [], []
    urls, titles = set(), set()
    for source, url in FEEDS.items():
        try:
            rows = sorted(
                articles(fetch(url), source, start, end),
                key=lambda r: (r["published_at"], r["url"]),
                reverse=True,
            )
        except (OSError, HTTPException, ValueError, ElementTree.ParseError):
            unavailable.append(source)
            continue
        count = 0
        for row in rows:
            title = row["title"].casefold()
            if row["url"] in urls or title in titles:
                continue
            selected.append(row)
            urls.add(row["url"])
            titles.add(title)
            count += 1
            if count == 3:
                break
    if len(unavailable) == len(FEEDS):
        raise RuntimeError("Все новостные источники недоступны.")
    return {
        "edition": str(edition),
        "from": start.isoformat(),
        "until": end.isoformat(),
        "unavailable_sources": unavailable,
        "stories": selected,
    }
