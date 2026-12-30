"""작은 방어 테스트: 길이·횟수·유료 호출의 한도, 바깥에 보이는 것.

임베딩 공급사는 부르지 않는다. 테스트 데이터는 지어낸 문장만 쓴다 (P8).
"""

import os
import subprocess
import sys
import threading
import time
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from django.conf import settings as django_settings
from django.core.cache import cache
from django.core.management import call_command
from django.db import connection
from ninja.throttling import SimpleRateThrottle

from core import embeddings
from core.models import EMBEDDING_DIMENSIONS, Entry, EntryEmbedding
from core.retrieval import PAUSED_KEY, ensure_embeddings, get_history_context
from core.schemas import MAX_CONTENT_LENGTH

TOKEN = "test-token"
DAY0 = datetime(2026, 11, 1, 12, 0, tzinfo=timezone(timedelta(hours=9)))
VECTOR = [1.0] + [0.0] * (EMBEDDING_DIMENSIONS - 1)


@pytest.fixture(autouse=True)
def calls(settings, monkeypatch):
    settings.ZF_TOKEN = TOKEN
    settings.EMBEDDING_MODEL = "fake-1"
    settings.EMBEDDING_DAILY_LIMIT = 300
    seen = []

    def fake_embed(texts):
        seen.append(list(texts))
        return [VECTOR for _ in texts]

    monkeypatch.setattr(embeddings, "embed_texts", fake_embed)
    return seen


def entry(days=0):
    return Entry.objects.create(
        id=uuid.uuid4(), content=f"지어낸 문장 {days}", source="web", written_at=DAY0 + timedelta(days=days)
    )


def auth(token=TOKEN):
    return {"HTTP_AUTHORIZATION": f"Bearer {token}"}


def post(client, content):
    payload = {"id": str(uuid.uuid4()), "content": content, "source": "web", "written_at": DAY0.isoformat()}
    return client.post("/api/entries", payload, content_type="application/json", **auth())


# ---- 길이와 횟수 ----


@pytest.mark.django_db
def test_content_length_limit(client):
    assert post(client, "가" * MAX_CONTENT_LENGTH).status_code == 201
    assert post(client, "가" * (MAX_CONTENT_LENGTH + 1)).status_code == 422
    assert Entry.objects.count() == 1


@pytest.mark.django_db
def test_huge_body_is_refused_before_parsing(client):
    assert post(client, "a" * (django_settings.DATA_UPLOAD_MAX_MEMORY_SIZE + 1)).status_code in (400, 413)
    assert not Entry.objects.exists()


@pytest.mark.django_db
def test_related_requests_are_throttled_but_writing_is_not(client, monkeypatch):
    monkeypatch.setattr(SimpleRateThrottle, "timer", lambda self: 1000.0)
    e = entry()
    codes = [client.get(f"/api/entries/{e.id}/context", **auth()).status_code for _ in range(61)]
    assert codes[:60] == [200] * 60 and codes[60] == 429
    assert post(client, "지어낸 문장").status_code == 201


@pytest.mark.django_db
def test_everything_has_a_ceiling(client, monkeypatch):
    monkeypatch.setattr(SimpleRateThrottle, "timer", lambda self: 1000.0)
    codes = [client.get("/api/namings", **auth()).status_code for _ in range(301)]
    assert codes[299] == 200 and codes[300] == 429


# ---- 유료 호출 ----


@pytest.mark.django_db
def test_daily_limit(settings, calls):
    settings.EMBEDDING_DAILY_LIMIT = 2
    entry(0), entry(1)
    query = entry(2)
    # 오래된 것부터 둘만 만들고, 이 기록 차례는 오지 않는다
    with pytest.raises(embeddings.EmbeddingUnavailable):
        get_history_context(query)
    with pytest.raises(embeddings.EmbeddingUnavailable):
        get_history_context(query)
    assert [len(c) for c in calls] == [2]

    # 다음 날이면 이어서 만든다
    EntryEmbedding.objects.update(updated_at=datetime.now(timezone.utc) - timedelta(days=2))
    assert len(get_history_context(query)) == 2


@pytest.mark.django_db
def test_zero_turns_off_new_calls_but_keeps_what_exists(settings, calls):
    entry(0)
    query = entry(1)
    ensure_embeddings()
    settings.EMBEDDING_DAILY_LIMIT = 0
    entry(2)
    assert len(get_history_context(query)) == 1
    assert len(calls) == 1


@pytest.mark.django_db
def test_command_ignores_daily_limit(settings):
    settings.EMBEDDING_DAILY_LIMIT = 0
    entry(0), entry(1)
    call_command("embed_entries")
    assert EntryEmbedding.objects.count() == 2


@pytest.mark.django_db
def test_failure_is_not_repeated_right_away(client, monkeypatch):
    tried = []

    def broken(texts):
        tried.append(1)
        raise embeddings.EmbeddingUnavailable("down")

    monkeypatch.setattr(embeddings, "embed_texts", broken)
    entry(0)
    query = entry(1)
    for _ in range(3):
        assert client.get(f"/api/entries/{query.id}/context", **auth()).status_code == 503
    assert len(tried) == 1
    cache.delete(PAUSED_KEY)  # 쉬는 시간이 끝나면 다시 해 본다
    client.get(f"/api/entries/{query.id}/context", **auth())
    assert len(tried) == 2


@pytest.mark.django_db(transaction=True)
def test_overlapping_requests_pay_once(monkeypatch):
    sent = []

    def slow(texts):
        sent.extend(texts)
        time.sleep(0.5)
        return [VECTOR for _ in texts]

    monkeypatch.setattr(embeddings, "embed_texts", slow)
    entry(0), entry(1)

    def run():
        try:
            ensure_embeddings()
        finally:
            connection.close()

    threads = [threading.Thread(target=run) for _ in range(2)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert len(sent) == 2


def test_batches_keep_order_and_limits(monkeypatch):
    monkeypatch.setattr(embeddings, "BATCH_SIZE", 3)
    monkeypatch.setattr(embeddings, "BATCH_CHARS", 10)
    texts = ["가" * 6, "나" * 5, "다", "라", "마", "바" * 20, "사"]
    got = list(embeddings.batches(texts))
    assert [t for b in got for t in b] == texts
    assert [len(b) for b in got] == [1, 3, 1, 1, 1]
    assert list(embeddings.batches([])) == []


# ---- 바깥에 보이는 것 ----


@pytest.mark.django_db
def test_non_ascii_token_is_401_not_500(client):
    assert client.get("/api/entries", **auth("가짜토큰")).status_code == 401
    assert client.get("/api/entries", **auth("caf\xe9")).status_code == 401


def test_csp_header_on_web_app(client, tmp_path, settings):
    (tmp_path / "index.html").write_text("<!doctype html>", encoding="utf-8")
    settings.WEB_BUILD_DIR = tmp_path
    settings.SECURE_CSP = settings.WEB_CSP
    csp = client.get("/")["Content-Security-Policy"]
    assert "default-src 'self'" in csp and "frame-ancestors 'none'" in csp
    # 스크립트에는 예외가 없다
    assert "script-src" not in csp and "unsafe-eval" not in csp


@pytest.mark.parametrize("debug, visible", [("false", False), ("true", True)])
def test_production_hides_docs_and_admin(debug, visible):
    """설정은 시작할 때 읽히므로 새 프로세스에서 확인한다."""
    code = (
        "import django; django.setup()\n"
        "from django.conf import settings\n"
        "from core.api import api\n"
        "print(bool(api.docs_url), bool(api.openapi_url), settings.ADMIN_ENABLED, "
        "settings.SECURE_HSTS_SECONDS > 0, bool(settings.SECURE_CSP))"
    )
    env = {**os.environ, "DJANGO_SETTINGS_MODULE": "config.settings", "DJANGO_DEBUG": debug, "DJANGO_SECRET_KEY": "test"}
    env.pop("DJANGO_ADMIN_ENABLED", None)
    out = subprocess.run(
        [sys.executable, "-c", code], cwd=django_settings.BASE_DIR, env=env, capture_output=True, text=True, check=True
    )
    assert out.stdout.split() == [str(visible)] * 3 + [str(not visible)] * 2
