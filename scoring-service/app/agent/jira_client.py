"""Minimal async Jira Cloud REST v3 client for the scoring agent (httpx).

Reads use the invoking user's token (`x-forge-oauth-user`) where present, else the
app system token. Writes use the app system token (`x-forge-oauth-system`) so they
are attributed to the app, falling back to the user token. Tokens are held only on
this object for one pipeline run and are never logged.
"""
from __future__ import annotations

import logging
from typing import Any, Iterable

import httpx

log = logging.getLogger("constellate.agent.jira")

MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024


class JiraError(Exception):
    def __init__(self, status: int, method: str, path: str, detail: str = ""):
        self.status = status
        self.method = method
        self.path = path
        self.detail = detail[:300]
        super().__init__(f"Jira {method} {path} -> HTTP {status}")

    @property
    def is_auth(self) -> bool:
        return self.status in (401, 403)


class JiraClient:
    def __init__(
        self,
        base_url: str,
        system_token: str | None,
        user_token: str | None,
        transport: httpx.AsyncBaseTransport | None = None,
        timeout: float = 30.0,
    ):
        if not system_token and not user_token:
            raise JiraError(401, "INIT", "-", "No Forge OAuth token was forwarded (x-forge-oauth-system / x-forge-oauth-user)")
        self.base_url = base_url.rstrip("/")
        self._system = system_token
        self._user = user_token
        self._client = httpx.AsyncClient(timeout=timeout, transport=transport, follow_redirects=True)
        self._field_ids: dict[str, str | None] = {}

    async def aclose(self) -> None:
        await self._client.aclose()
        # Drop tokens as soon as the run ends.
        self._system = None
        self._user = None

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        await self.aclose()

    def _token(self, write: bool) -> str:
        tok = (self._system or self._user) if write else (self._user or self._system)
        if not tok:
            raise JiraError(401, "AUTH", "-", "token no longer available")
        return tok

    async def _request(self, method: str, path: str, *, write: bool = False, ok=(200, 201, 204),
                       headers: dict | None = None, **kw) -> httpx.Response:
        url = f"{self.base_url}{path}"
        h = {"Authorization": f"Bearer {self._token(write)}", "Accept": "application/json"}
        if headers:
            h.update(headers)
        resp = await self._client.request(method, url, headers=h, **kw)
        if resp.status_code not in ok:
            detail = ""
            try:
                detail = resp.text
            except Exception:
                pass
            log.info("jira %s %s -> %s", method, path, resp.status_code)
            raise JiraError(resp.status_code, method, path, detail)
        return resp

    # --- reads ---------------------------------------------------------------
    async def get_issue(self, key: str, fields: Iterable[str]) -> dict:
        r = await self._request("GET", f"/rest/api/3/issue/{key}", params={"fields": ",".join(fields)})
        return r.json()

    async def download_attachment(self, attachment_id: str, max_bytes: int = MAX_ATTACHMENT_BYTES) -> bytes:
        r = await self._request("GET", f"/rest/api/3/attachment/content/{attachment_id}",
                                params={"redirect": "false"}, headers={"Accept": "*/*"})
        data = r.content
        if len(data) > max_bytes:
            raise ValueError(f"Attachment is larger than {max_bytes // (1024 * 1024)} MB")
        return data

    async def list_fields(self) -> list[dict]:
        r = await self._request("GET", "/rest/api/3/field")
        return r.json()

    async def find_field_id(self, name: str) -> str | None:
        if name not in self._field_ids:
            fields = await self.list_fields()
            for f in fields:
                self._field_ids.setdefault(f.get("name"), f.get("id"))
            self._field_ids.setdefault(name, None)
        return self._field_ids[name]

    async def list_transitions(self, key: str) -> list[dict]:
        r = await self._request("GET", f"/rest/api/3/issue/{key}/transitions")
        return r.json().get("transitions", [])

    # --- writes --------------------------------------------------------------
    async def upload_attachment(self, key: str, filename: str, data: bytes, content_type: str = "image/png") -> dict:
        r = await self._request(
            "POST", f"/rest/api/3/issue/{key}/attachments", write=True,
            headers={"X-Atlassian-Token": "no-check"},
            files={"file": (filename, data, content_type)},
        )
        body = r.json()
        return body[0] if isinstance(body, list) and body else (body or {})

    async def set_issue_property(self, key: str, prop: str, value: Any) -> None:
        await self._request("PUT", f"/rest/api/3/issue/{key}/properties/{prop}", write=True, json=value)

    async def set_app_field_value(self, field_id: str, issue_id: str | int, value: Any) -> None:
        body = {"updates": [{"issueIds": [int(issue_id)], "value": value}]}
        await self._request("PUT", f"/rest/api/3/app/field/{field_id}/value", write=True, json=body)

    async def add_labels(self, key: str, labels: Iterable[str]) -> None:
        body = {"update": {"labels": [{"add": l} for l in labels]}}
        await self._request("PUT", f"/rest/api/3/issue/{key}", write=True, json=body,
                            params={"notifyUsers": "false"})

    async def add_comment(self, key: str, adf_doc: dict) -> dict:
        r = await self._request("POST", f"/rest/api/3/issue/{key}/comment", write=True, json={"body": adf_doc})
        return r.json()

    async def transition_to(self, key: str, target_names: list[str]) -> str | None:
        """Transition to the first available target status (by status name, then transition name).

        Returns the status name reached, or None if no matching transition exists.
        """
        transitions = await self.list_transitions(key)
        for target in target_names:
            t_low = target.lower()
            for t in transitions:
                to_name = ((t.get("to") or {}).get("name") or "").lower()
                if to_name == t_low or (t.get("name") or "").lower() == t_low:
                    await self._request("POST", f"/rest/api/3/issue/{key}/transitions", write=True,
                                        json={"transition": {"id": t["id"]}})
                    return (t.get("to") or {}).get("name") or target
        return None
