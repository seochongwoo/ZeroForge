"""색 남기기 테스트. 글과 함께, 또는 글 대신 색 하나.

테스트 데이터는 지어낸 문장만 쓴다 (P8).
"""

import uuid
from datetime import datetime, timedelta, timezone

import pytest

from core import embeddings
from core.models import Entry, EntryEmbedding
from core.retrieval import ensure_embeddings, get_history_context

TOKEN = "test-token"
KST = timezone(timedelta(hours=9))

pytestmark = pytest.mark.django_db


@pytest.fixture(autouse=True)
def zf_token(settings):
    settings.ZF_TOKEN = TOKEN


def post(client, body):
    return client.post("/api/entries", body, content_type="application/json", HTTP_AUTHORIZATION=f"Bearer {TOKEN}")


def payload(day=1, **fields):
    return {
        "id": str(uuid.uuid4()),
        "source": "web",
        "written_at": datetime(2026, 11, day, 12, 0, tzinfo=KST).isoformat(),
        **fields,
    }


def test_text_with_color(client):
    res = post(client, payload(content="지어낸 문장: 비가 왔다", color="#2f4e7a"))
    assert res.status_code == 201
    # 대소문자를 하나로 맞춰 저장한다
    assert res.json()["color"] == "#2F4E7A"
    assert Entry.objects.get().color == "#2F4E7A"


def test_text_without_color_stays_as_before(client):
    res = post(client, payload(content="지어낸 문장: 그냥 글"))
    assert res.status_code == 201
    assert res.json()["color"] is None


@pytest.mark.parametrize("content", [None, "", "   "])
def test_color_alone_is_a_record(client, content):
    body = payload(color="#C8574F")
    if content is not None:
        body["content"] = content
    res = post(client, body)
    assert res.status_code == 201
    assert res.json()["content"] == ""
    assert Entry.objects.get().content == ""


@pytest.mark.parametrize("body", [{}, {"content": "  "}, {"content": "", "color": None}])
def test_nothing_at_all_is_not_a_record(client, body):
    assert post(client, payload(**body)).status_code == 422
    assert Entry.objects.count() == 0


@pytest.mark.parametrize("color", ["red", "#fff", "#12345G", "2F4E7A", "#2F4E7A0"])
def test_bad_color_is_rejected(client, color):
    assert post(client, payload(content="지어낸 문장", color=color)).status_code == 422


def test_color_comes_along_in_refs(client):
    old = post(client, payload(day=1, color="#74A06A")).json()
    new = post(client, payload(day=2, content="지어낸 문장: 이어서", continues=[old["id"]])).json()
    assert new["continues"][0]["color"] == "#74A06A"
    assert new["continues"][0]["content"] == ""


def test_color_only_records_are_not_embedded(settings, monkeypatch):
    settings.EMBEDDING_MODEL = "fake-1"
    calls = []

    def fake_embed(texts):
        calls.append(list(texts))
        return [[1.0] + [0.0] * 1023 for _ in texts]

    monkeypatch.setattr(embeddings, "embed_texts", fake_embed)
    day = datetime(2026, 11, 1, tzinfo=KST)
    Entry.objects.create(id=uuid.uuid4(), content="지어낸 문장", source="web", written_at=day)
    colored = Entry.objects.create(
        id=uuid.uuid4(), content="", color="#5AA3A0", source="web", written_at=day + timedelta(days=1)
    )

    assert ensure_embeddings() == 1
    assert calls == [["지어낸 문장"]]
    assert not EntryEmbedding.objects.filter(entry=colored).exists()
    # 글이 없으니 닮은 기록도 찾지 않는다
    assert get_history_context(colored) == []
