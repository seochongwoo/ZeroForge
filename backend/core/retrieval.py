"""검색 계층 (Step 8-2). 서기가 무엇을 참고할지 정한다.

생성보다 먼저다. 주석이 상투적이면 프롬프트보다 이 파일을 먼저 의심한다 (develop_plan Step 8-8).
여기서 나오는 점수는 기록끼리 얼마나 가까운지일 뿐, 기록이나 나에 대한 평가가 아니다 (P1).
"""

from dataclasses import dataclass

from django.conf import settings
from django.core.cache import cache
from django.db import connection, transaction
from django.utils import timezone
from pgvector.django import CosineDistance

from . import embeddings
from .models import Entry, EntryEmbedding, NamingLink

# 가중치. 실험하면서 고친다. 의미가 가까운 것이 먼저이고, 나머지는 같은 값일 때의 순서를 돕는 정도다
WEIGHT_SIMILARITY = 1.0
WEIGHT_RECENCY = 0.1
# 이름은 지금 "성찰"·"부정" 같은 마음 상태라 기록 여럿이 함께 쓴다. 주제 신호로는 약해서, 거의 같을 때 순서만 정한다
WEIGHT_SHARED_NAMING = 0.03
# 이만큼 시간이 지나면 최근성 가산이 절반이 된다
RECENCY_HALF_LIFE_DAYS = 60
# 의미 유사도로 먼저 고른 뒤 다시 줄 세우는 후보 수
CANDIDATES = 50
DEFAULT_LIMIT = 5
# 이보다 의미가 먼 기록은 "참고할 과거"로 치지 않는다 (P3). 2026-11-21 실제 기록 14개로 본 첫 기준:
# 0.6 이상은 다 관련 있어 보였다. 기록이 늘면 다시 본다. 가산점이 아니라 유사도 자체에 건다
MIN_SIMILARITY = 0.6

# 임베딩에 실패하면 이만큼 쉰다. 기록을 펼칠 때마다 실패할 호출을 되풀이하지 않게
PAUSE_SECONDS = 60
PAUSED_KEY = "embedding-paused"
# 임베딩을 한 번에 하나씩만 만들기 위한 PostgreSQL 잠금 번호 (다른 곳과 겹치지 않는 아무 수)
EMBEDDING_LOCK = 20_261_230


@dataclass
class ContextItem:
    entry: Entry
    similarity: float
    recency: float
    shared_naming: bool
    score: float


def _missing_embeddings():
    # 색만 남긴 기록은 의미를 잴 글이 없다
    return (
        Entry.objects.exclude(embedding__model=embeddings.current_model())
        .exclude(content="")
        .order_by("written_at", "id")
    )


def _left_today() -> int:
    """오늘 더 임베딩할 수 있는 기록 수."""
    midnight = timezone.localtime().replace(hour=0, minute=0, second=0, microsecond=0)
    made = EntryEmbedding.objects.filter(updated_at__gte=midnight).count()
    return max(0, settings.EMBEDDING_DAILY_LIMIT - made)


def ensure_embeddings(*, guarded: bool = True) -> int:
    """임베딩이 없거나 지금 모델과 다른 기록을 임베딩한다. 만든 개수를 돌려준다.

    쓰기 경로에는 넣지 않는다: 공급사가 멈춰도 기록 저장은 늦어지거나 실패하면 안 된다.

    유료 호출이라 화면에서 부를 때(guarded)는 울타리를 둔다: 하루 한도, 실패한 뒤 잠시 쉬기.
    직접 실행하는 embed_entries 명령은 모델을 바꿀 때 전부 다시 만들 수 있게 한도를 적용하지 않는다.
    """
    if not _missing_embeddings().exists():
        return 0
    if guarded and cache.get(PAUSED_KEY):
        raise embeddings.EmbeddingUnavailable("방금 임베딩에 실패해 잠시 쉬고 있습니다")
    try:
        with transaction.atomic():
            # 한 번에 하나씩. 겹친 요청이 같은 글을 두 번 보내 비용이 두 번 들지 않게, 기다린 쪽은 다시 센다
            with connection.cursor() as cursor:
                cursor.execute("SELECT pg_advisory_xact_lock(%s)", [EMBEDDING_LOCK])
            missing = _missing_embeddings()
            missing = list(missing[: _left_today()] if guarded else missing)
            if not missing:
                return 0
            vectors = embeddings.embed_texts([e.content for e in missing])
            model = embeddings.current_model()
            for entry, vector in zip(missing, vectors, strict=True):
                EntryEmbedding.objects.update_or_create(entry=entry, defaults={"model": model, "vector": vector})
    except embeddings.EmbeddingUnavailable:
        cache.set(PAUSED_KEY, True, PAUSE_SECONDS)
        raise
    return len(missing)


def _accepted_naming_ids(entry_ids) -> dict:
    out: dict = {}
    links = NamingLink.objects.filter(entry_id__in=entry_ids, status=NamingLink.Status.ACCEPTED)
    for entry_id, naming_id in links.values_list("entry_id", "naming_id"):
        out.setdefault(entry_id, set()).add(naming_id)
    return out


def get_history_context(
    entry: Entry, limit: int = DEFAULT_LIMIT, min_similarity: float = MIN_SIMILARITY
) -> list[ContextItem]:
    """이 기록보다 먼저 쓴 기록 중에서 서기가 참고할 것.

    의미 유사도 + 최근성 + 내가 같은 이름을 붙였는지. 의미가 min_similarity보다 먼 기록은 빼고,
    그래서 남는 것이 없으면 빈 목록 (P3).
    고정한 기록(develop_plan에 적힌 세 번째 신호)은 고정 기능이 생기면 더한다.
    """
    if not entry.content or not Entry.objects.filter(written_at__lt=entry.written_at).exists():
        return []
    ensure_embeddings()
    query = (
        EntryEmbedding.objects.filter(entry=entry, model=embeddings.current_model())
        .values_list("vector", flat=True)
        .first()
    )
    if query is None:
        raise embeddings.EmbeddingUnavailable("오늘 새로 만들 수 있는 임베딩을 다 썼습니다")

    candidates = list(
        EntryEmbedding.objects.filter(model=embeddings.current_model(), entry__written_at__lt=entry.written_at)
        .select_related("entry")
        .annotate(distance=CosineDistance("vector", query))
        .order_by("distance")[:CANDIDATES]
    )
    names = _accepted_naming_ids([entry.id, *(c.entry_id for c in candidates)])
    own_names = names.get(entry.id, set())

    items = []
    for c in candidates:
        similarity = 1.0 - float(c.distance)
        if similarity < min_similarity:
            continue
        age_days = (entry.written_at - c.entry.written_at).total_seconds() / 86400
        recency = 0.5 ** (age_days / RECENCY_HALF_LIFE_DAYS)
        shared = bool(own_names & names.get(c.entry_id, set()))
        score = WEIGHT_SIMILARITY * similarity + WEIGHT_RECENCY * recency + WEIGHT_SHARED_NAMING * shared
        items.append(ContextItem(c.entry, similarity, recency, shared, score))
    items.sort(key=lambda i: (-i.score, -i.entry.written_at.timestamp()))
    return items[:limit]
