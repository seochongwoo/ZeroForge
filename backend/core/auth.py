import secrets

from django.conf import settings
from ninja.security import HttpBearer


class TokenAuth(HttpBearer):
    """단일 사용자 토큰. 혼자 쓰는 동안은 이걸로 충분하다 (ADR 0001)."""

    def authenticate(self, request, token):
        expected = settings.ZF_TOKEN
        # 토큰이 설정되지 않았으면 모든 요청을 거부한다.
        # 바이트로 비교한다: 문자열 비교는 ASCII가 아닌 토큰에서 예외가 나 401 대신 500이 된다
        if expected and secrets.compare_digest(token.encode(), expected.encode()):
            return token
        return None
