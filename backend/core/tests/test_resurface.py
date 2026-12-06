"""이맘때 기록 테스트. 지어낸 문장만 쓴다 (P8)."""

import uuid
from datetime import datetime, timedelta, timezone

import pytest

from core.models import Entry

TOKEN = "test-token"
KST = timezone(timedelta(hours=9))
NOW = datetime(2026, 12, 6, 14, 0, tzinfo=KST)

pytestmark = pytest.mark.django_db


@pytest.fixture(autouse=True)
def zf_token(settings):
    settings.ZF_TOKEN = TOKEN


def entry(at, text="지어낸 문장"):
    return Entry.objects.create(id=uuid.uuid4(), content=text, source="web", written_at=at)


def get(client, now=NOW, auth=True):
    headers = {"HTTP_AUTHORIZATION": f"Bearer {TOKEN}"} if auth else {}
    return client.get("/api/entries/resurface", {"now": now.isoformat()}, **headers)


def test_nothing_around_this_time(client):
    entry(NOW - timedelta(days=3))
    entry(NOW - timedelta(days=15))
    res = get(client)
    assert res.status_code == 200 and res.json() == []


def test_one_week_ago(client):
    e = entry(NOW - timedelta(days=7, hours=2))
    body = get(client).json()
    assert [(b["entry"]["id"], b["days_ago"]) for b in body] == [(str(e.id), 7)]


def test_farther_past_comes_first(client):
    entry(NOW - timedelta(days=7))
    month = entry(NOW - timedelta(days=30, hours=5))
    body = get(client).json()
    assert body[0]["entry"]["id"] == str(month.id) and body[0]["days_ago"] == 30


def test_closest_to_this_time_of_day(client):
    entry(NOW - timedelta(days=7, hours=6))
    close = entry(NOW - timedelta(days=7, minutes=20))
    entry(NOW - timedelta(days=6, hours=20))
    assert get(client).json()[0]["entry"]["id"] == str(close.id)


def test_window_edges(client):
    entry(NOW - timedelta(days=8, hours=1))  # 하루 넘게 벗어나면 이맘때가 아니다
    assert get(client).json() == []
    inside = entry(NOW - timedelta(days=8))  # 딱 하루 차이까지는 이맘때
    assert get(client).json()[0]["entry"]["id"] == str(inside.id)


def test_only_one_and_no_counts(client):
    for h in range(5):
        entry(NOW - timedelta(days=7, hours=h))
    body = get(client).json()
    assert len(body) == 1
    assert set(body[0]) == {"entry", "days_ago"}


def test_now_needs_timezone_and_token(client):
    naive = client.get("/api/entries/resurface", {"now": "2026-12-06T14:00:00"}, HTTP_AUTHORIZATION=f"Bearer {TOKEN}")
    assert naive.status_code == 422
    assert get(client, auth=False).status_code == 401
