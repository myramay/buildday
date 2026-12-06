"""Forge Invocation Token (FIT) verification.

Mirrors @forge-ahead/remote (used by atlassian-labs/explore-forge-remote-agent):
- `Authorization: Bearer <FIT>`, RS256 only, header must carry a `kid`
- keys from https://forge.cdn.prod.atlassian-dev.net/.well-known/jwks.json (cached)
- `aud` == our app ARI (ari:cloud:ecosystem::app/<uuid>), `iss` == "forge/invocation-token", `exp` required
Claims used: app.apiBaseUrl, context.cloudId, context.siteUrl, principal.
Forwarded tokens: `x-forge-oauth-system`, `x-forge-oauth-user` (never logged, never stored).
"""
from __future__ import annotations

import asyncio
import logging
import os
import time
from dataclasses import dataclass, field
from typing import Any, Awaitable, Callable

import httpx
import jwt

log = logging.getLogger("constellate.agent.fit")

ATLASSIAN_FORGE_JWKS_URL = "https://forge.cdn.prod.atlassian-dev.net/.well-known/jwks.json"
FORGE_ISSUER = "forge/invocation-token"
SYSTEM_TOKEN_HEADER = "x-forge-oauth-system"
USER_TOKEN_HEADER = "x-forge-oauth-user"

JwksFetcher = Callable[[], Awaitable[dict]]


class FitError(Exception):
    """FIT missing or invalid. The message is safe to return to the caller."""


def app_ari(app_id: str) -> str:
    return app_id if app_id.startswith("ari:") else f"ari:cloud:ecosystem::app/{app_id}"


@dataclass
class ForgeContext:
    claims: dict[str, Any]
    system_token: str | None = field(default=None, repr=False)
    user_token: str | None = field(default=None, repr=False)

    @property
    def cloud_id(self) -> str | None:
        ctx = self.claims.get("context") or {}
        cid = ctx.get("cloudId")
        if cid:
            return str(cid)
        # Fallback: installation context ARI "ari:cloud:jira::site/<cloudId>"
        app = self.claims.get("app") or {}
        for c in ((app.get("installation") or {}).get("contexts") or []):
            if isinstance(c, str) and c.startswith("ari:cloud:jira::site/"):
                return c.split("/", 1)[1]
        return None

    @property
    def api_base_url(self) -> str | None:
        app = self.claims.get("app") or {}
        return app.get("apiBaseUrl") or app.get("apiBaseURL")

    @property
    def site_url(self) -> str | None:
        return (self.claims.get("context") or {}).get("siteUrl")

    @property
    def install_key(self) -> str | None:
        """One key per Jira site + Forge environment: which learned model this installation uses."""
        app = self.claims.get("app") or {}
        env = (app.get("environment") or {}).get("id") or app.get("environmentId")
        cid = self.cloud_id
        if cid and env:
            return f"{cid}:{env}"
        inst = app.get("installationId")
        return str(inst) if inst else (cid or None)

    @property
    def principal(self) -> str | None:
        return self.claims.get("principal") or self.claims.get("sub")

    def jira_base_url(self) -> str:
        """Base for Jira REST calls: FIT app.apiBaseUrl, else api.atlassian.com/ex/jira/{cloudId}."""
        override = os.environ.get("JIRA_API_BASE_URL")  # local simulation only
        if override:
            return override.rstrip("/")
        if self.api_base_url:
            return self.api_base_url.rstrip("/")
        if self.cloud_id:
            return f"https://api.atlassian.com/ex/jira/{self.cloud_id}"
        raise FitError("FIT carries neither app.apiBaseUrl nor context.cloudId")


class FitVerifier:
    def __init__(
        self,
        audience: str,
        jwks_url: str = ATLASSIAN_FORGE_JWKS_URL,
        issuer: str = FORGE_ISSUER,
        jwks_fetcher: JwksFetcher | None = None,
        cache_ttl_s: float = 3600.0,
        min_refetch_interval_s: float = 30.0,
        leeway_s: int = 10,
        skip_verification: bool = False,
    ):
        self.audience = app_ari(audience)
        self.jwks_url = jwks_url
        self.issuer = issuer
        self._fetch = jwks_fetcher or self._default_fetch
        self.cache_ttl_s = cache_ttl_s
        self.min_refetch_interval_s = min_refetch_interval_s
        self.leeway_s = leeway_s
        self.skip_verification = skip_verification
        self._keys: dict[str, Any] = {}
        self._fetched_at = 0.0
        self._lock = asyncio.Lock()

    async def _default_fetch(self) -> dict:
        async with httpx.AsyncClient(timeout=10) as client:
            r = await client.get(self.jwks_url)
            r.raise_for_status()
            return r.json()

    async def _key_for(self, kid: str):
        fresh = time.monotonic() - self._fetched_at < self.cache_ttl_s
        if kid in self._keys and fresh:
            return self._keys[kid]
        async with self._lock:
            age = time.monotonic() - self._fetched_at
            if kid not in self._keys or age >= self.cache_ttl_s:
                if age >= self.min_refetch_interval_s or not self._keys:
                    try:
                        jwks = await self._fetch()
                    except Exception as exc:  # network trouble: keep old keys
                        log.warning("JWKS fetch failed: %s", type(exc).__name__)
                        jwks = None
                    if jwks:
                        keys = {}
                        for jwk in jwks.get("keys", []):
                            if jwk.get("kid") and jwk.get("kty") == "RSA":
                                keys[jwk["kid"]] = jwt.PyJWK(jwk, algorithm="RS256").key
                        self._keys = keys
                        self._fetched_at = time.monotonic()
        if kid not in self._keys:
            raise FitError("FIT signing key not found")
        return self._keys[kid]

    async def verify(self, authorization: str | None) -> dict[str, Any]:
        if not authorization or not authorization.startswith("Bearer "):
            if self.skip_verification:
                return {}
            raise FitError("Missing or malformed Authorization header")
        token = authorization[len("Bearer "):].strip()
        if self.skip_verification:
            try:
                return jwt.decode(token, options={"verify_signature": False})
            except jwt.PyJWTError:
                return {}
        try:
            header = jwt.get_unverified_header(token)
        except jwt.PyJWTError:
            raise FitError("Malformed FIT")
        if header.get("alg") != "RS256":
            raise FitError("Unsupported FIT algorithm")
        kid = header.get("kid")
        if not isinstance(kid, str) or not kid:
            raise FitError("FIT has no key id")
        key = await self._key_for(kid)
        try:
            return jwt.decode(
                token,
                key,
                algorithms=["RS256"],
                audience=self.audience,
                issuer=self.issuer,
                leeway=self.leeway_s,
                options={"require": ["exp", "aud", "iss"]},
            )
        except jwt.ExpiredSignatureError:
            raise FitError("FIT expired")
        except jwt.InvalidAudienceError:
            raise FitError("FIT audience does not match this app")
        except jwt.InvalidIssuerError:
            raise FitError("FIT issuer is not forge/invocation-token")
        except jwt.PyJWTError as exc:
            raise FitError(f"FIT invalid: {type(exc).__name__}")

    async def context_from_headers(self, headers) -> ForgeContext:
        claims = await self.verify(headers.get("authorization"))
        return ForgeContext(
            claims=claims,
            system_token=headers.get(SYSTEM_TOKEN_HEADER) or None,
            user_token=headers.get(USER_TOKEN_HEADER) or None,
        )
