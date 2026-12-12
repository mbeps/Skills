# Passwordless SSPI Authentication for HTTPS Through a Proxy

## Why `Session.auth` Does Not Work

An HTTPS request through a forward proxy runs in this order:

1. urllib3 opens a TCP connection to the proxy.
2. urllib3 sends `CONNECT host:443`, using the `proxy_headers` value. It does not use the `PreparedRequest` headers.
3. The proxy answers `407`. `http.client._tunnel()` raises `OSError("Tunnel connection failed: 407")`, and urllib3 raises `ProxyError`.
4. `Session.auth` and response hooks never run, because no origin response exists.

Verified on the workstation: an `AuthBase` that set `Proxy-Authorization` on the `PreparedRequest` still produced the 407 failure inside `_tunnel()`.

Also, `HTTPAdapter.proxy_headers()` is called once when urllib3 creates the `ProxyManager`. Its result is cached for the adapter's lifetime. A Kerberos token therefore expires, and a 2-leg NTLM challenge cannot be answered.

## Pattern: Override the Tunnel

```python
from http.client import HTTPResponse
from typing import Any, override

from requests.adapters import HTTPAdapter
from urllib3.connection import HTTPSConnection
from urllib3.connectionpool import HTTPSConnectionPool
from urllib3.poolmanager import ProxyManager


class SspiHTTPSConnection(HTTPSConnection):
    @override
    def _tunnel(self) -> None:
        try:
            self._establish_sspi_tunnel()  # 1-leg Kerberos, or 2-leg 407 NTLM
        except BaseException:
            self.close()  # resets urllib3 state so the failure becomes ProxyError
            raise


class SspiHTTPSConnectionPool(HTTPSConnectionPool):
    ConnectionCls: Any = SspiHTTPSConnection


class SspiProxyAdapter(HTTPAdapter):
    @override
    def proxy_manager_for(self, proxy: str, **proxy_kwargs: Any) -> ProxyManager:
        manager = super().proxy_manager_for(proxy, **proxy_kwargs)
        manager.pool_classes_by_scheme = {**manager.pool_classes_by_scheme, "https": SspiHTTPSConnectionPool}
        return manager


# session.mount("https://", SspiProxyAdapter())
```

- urllib3 sets `_has_connected_to_proxy = True` before `_tunnel()`. Without `self.close()`, a tunnel failure raises `ConnectionError` instead of `ProxyError`. Verified.
- Build a new dictionary for `pool_classes_by_scheme`. The module-level dictionary in urllib3 is shared.
- `_establish_sspi_tunnel()` is the part you write. It is described below.

## SSPI Token Exchange

- `AcquireCredentialsHandleW(None, "Negotiate", SECPKG_CRED_OUTBOUND, ...)`. A `None` identity means the logged-on user.
- Use `"NTLM"` instead of `"Negotiate"` only when the Kerberos path must be avoided.
- `InitializeSecurityContextW` flags:
  - `ISC_REQ_ALLOCATE_MEMORY` (`0x100`). SSPI sizes the output buffer. Active Directory tokens can exceed 3.5 KB. A fixed 2 KB buffer fails with `SEC_E_INSUFFICIENT_MEMORY` (`0x80090321`). Release the buffer with `FreeContextBuffer`.
  - `ISC_REQ_CONNECTION` (`0x800`).
  - Do not add `ISC_REQ_DELEGATE`. It asks SSPI to delegate the user's Kerberos ticket, which a forward proxy does not need.
- `SEC_I_CONTINUE_NEEDED` (`0x00090312`) means another leg is needed. `SEC_E_OK` (`0`) means the context is complete. Any negative value is an error.
- Target SPN is `HTTP/<proxy host>`, not the origin host.
- When the SPN is unknown to Active Directory, SSPI downgrades to NTLM. This was verified: a 2-leg NTLM tunnel succeeded.
- Call `DeleteSecurityContext` and `FreeCredentialsHandle` in `finally` blocks.

## CONNECT Handshake

1. Send `CONNECT host:443 HTTP/1.1` with `Proxy-Authorization: Negotiate <base64>`.
2. A `200` response means the tunnel is open. Do not call `resp.read()`. An unframed response blocks until the socket closes.
3. A `407` response: read all `Proxy-Authenticate` headers with `resp.headers.get_all("Proxy-Authenticate")`. Choose the `Negotiate <token>` entry. The Fortinet proxy sends `Negotiate`, `NTLM` and `Basic` in that order. A `Basic` header must not hide the challenge.
4. Drain the `407` body on the same socket only when `resp.length is not None or resp.chunked`. Then send leg 2 on that socket. NTLM is bound to the TCP connection.
5. Never reconnect inside `_tunnel()`. urllib3 keeps the socket in a local variable. Replacing `self.sock` breaks the TLS wrap.
6. A `407` with `Connection: close` cannot complete a 2-leg handshake. Fail fast with `OSError`.
7. Create a new token for each TCP connection. Do not cache it.

## Binding Code (Windows Only)

Verified in the project with Python 3.14.8, requests 2.32.5 and urllib3 2.6.3. Only HTTPS targets through the proxy are tested. Call `open_negotiate_tunnel()` from `_tunnel()`, inside the `try` block that calls `self.close()`.

```python
import base64
import ctypes
from http import HTTPStatus
from http.client import HTTPResponse


class SecHandle(ctypes.Structure):
    _fields_ = [("dwLower", ctypes.c_size_t), ("dwUpper", ctypes.c_size_t)]


class SecBuffer(ctypes.Structure):
    _fields_ = [("cbBuffer", ctypes.c_uint32), ("BufferType", ctypes.c_uint32), ("pvBuffer", ctypes.c_void_p)]


class SecBufferDesc(ctypes.Structure):
    _fields_ = [("ulVersion", ctypes.c_uint32), ("cBuffers", ctypes.c_uint32), ("pBuffers", ctypes.POINTER(SecBuffer))]


SECPKG_CRED_OUTBOUND = 2
SECBUFFER_TOKEN = 2
ISC_REQ_ALLOCATE_MEMORY = 0x100
ISC_REQ_CONNECTION = 0x800
SEC_E_OK = 0
SEC_I_CONTINUE_NEEDED = 0x00090312

secur32 = ctypes.WinDLL("secur32")
secur32.AcquireCredentialsHandleW.argtypes = [
    ctypes.c_void_p, ctypes.c_wchar_p, ctypes.c_uint32, ctypes.c_void_p, ctypes.c_void_p,
    ctypes.c_void_p, ctypes.c_void_p, ctypes.POINTER(SecHandle), ctypes.POINTER(ctypes.c_int64),
]
secur32.AcquireCredentialsHandleW.restype = ctypes.c_int32
secur32.InitializeSecurityContextW.argtypes = [
    ctypes.POINTER(SecHandle), ctypes.POINTER(SecHandle), ctypes.c_wchar_p,
    ctypes.c_uint32, ctypes.c_uint32, ctypes.c_uint32,
    ctypes.POINTER(SecBufferDesc), ctypes.c_uint32,
    ctypes.POINTER(SecHandle), ctypes.POINTER(SecBufferDesc),
    ctypes.POINTER(ctypes.c_uint32), ctypes.POINTER(ctypes.c_int64),
]
secur32.InitializeSecurityContextW.restype = ctypes.c_int32
secur32.FreeContextBuffer.argtypes = [ctypes.c_void_p]
secur32.DeleteSecurityContext.argtypes = [ctypes.POINTER(SecHandle)]
secur32.FreeCredentialsHandle.argtypes = [ctypes.POINTER(SecHandle)]


class NegotiateClient:
    """One Negotiate context per TCP connection. Never reuse a token across connections."""

    def __init__(self, spn: str) -> None:
        self._spn = spn
        self._cred, self._ctx = SecHandle(), SecHandle()
        self._has_ctx = False
        expiry = ctypes.c_int64()
        status = secur32.AcquireCredentialsHandleW(
            None, "Negotiate", SECPKG_CRED_OUTBOUND, None, None, None, None,
            ctypes.byref(self._cred), ctypes.byref(expiry),
        )
        if status != SEC_E_OK:
            raise OSError(f"AcquireCredentialsHandleW failed: 0x{status & 0xFFFFFFFF:08X}")

    def step(self, challenge: bytes | None) -> bytes:
        in_desc = None
        if challenge is not None:
            in_data = ctypes.create_string_buffer(challenge, len(challenge))
            in_buf = SecBuffer(len(challenge), SECBUFFER_TOKEN, ctypes.cast(in_data, ctypes.c_void_p))
            in_desc = SecBufferDesc(0, 1, ctypes.pointer(in_buf))
        out_buf = SecBuffer(0, SECBUFFER_TOKEN, None)
        out_desc = SecBufferDesc(0, 1, ctypes.pointer(out_buf))
        attrs, expiry = ctypes.c_uint32(), ctypes.c_int64()
        status = secur32.InitializeSecurityContextW(
            ctypes.byref(self._cred),
            ctypes.byref(self._ctx) if self._has_ctx else None,
            self._spn, ISC_REQ_ALLOCATE_MEMORY | ISC_REQ_CONNECTION, 0, 0,
            ctypes.byref(in_desc) if in_desc is not None else None, 0,
            ctypes.byref(self._ctx), ctypes.byref(out_desc), ctypes.byref(attrs), ctypes.byref(expiry),
        )
        self._has_ctx = True
        token = ctypes.string_at(out_buf.pvBuffer, out_buf.cbBuffer) if out_buf.pvBuffer else b""
        if out_buf.pvBuffer:
            secur32.FreeContextBuffer(out_buf.pvBuffer)
        if status not in (SEC_E_OK, SEC_I_CONTINUE_NEEDED):
            raise OSError(f"InitializeSecurityContextW failed: 0x{status & 0xFFFFFFFF:08X}")
        return token

    def close(self) -> None:
        if self._has_ctx:
            secur32.DeleteSecurityContext(ctypes.byref(self._ctx))
        secur32.FreeCredentialsHandle(ctypes.byref(self._cred))
```

```python
def negotiate_challenge(resp: HTTPResponse) -> bytes | None:
    for value in resp.headers.get_all("Proxy-Authenticate") or ():
        scheme, _, token = value.partition(" ")
        if scheme.lower() == "negotiate" and token.strip():
            return base64.b64decode(token.strip(), validate=True)
    return None


def send_connect(sock, authority: str, token: bytes) -> HTTPResponse:
    encoded = base64.b64encode(token).decode("ascii")
    request = f"CONNECT {authority} HTTP/1.1\r\nHost: {authority}\r\nProxy-Authorization: Negotiate {encoded}\r\n\r\n"
    sock.sendall(request.encode("ascii"))
    resp = HTTPResponse(sock, method="CONNECT")
    try:
        resp.begin()
    except BaseException:
        resp.close()  # the open makefile() keeps the socket alive unless closed here
        raise
    return resp


def open_negotiate_tunnel(sock, authority: str, proxy_host: str) -> None:
    client = NegotiateClient(f"HTTP/{proxy_host}")
    try:
        challenge = None
        for _ in range(3):
            resp = send_connect(sock, authority, client.step(challenge))
            try:
                if resp.status == HTTPStatus.OK:
                    return
                if resp.status != HTTPStatus.PROXY_AUTHENTICATION_REQUIRED:
                    raise OSError(f"Tunnel connection failed: {resp.status} {resp.reason}")
                challenge = negotiate_challenge(resp)
                if challenge is None or resp.will_close:
                    raise OSError("No usable Negotiate challenge on the same socket")
                if resp.length is not None or resp.chunked:
                    resp.read()
            finally:
                resp.close()
        raise OSError("Negotiate handshake did not complete")
    finally:
        client.close()
```

The condensed version has no WPAD, no IPv6 bracket handling and no static proxy fallback. The project implementation is in `src/proxy/windows.py` (project-specific).

## Testing Without a Network

- Use `socket.socketpair()` with a peer thread. `HTTPResponse` reads through an 8 KB buffer, so if both legs are sent in one `sendall()`, leg 1 reads leg 2 and discards it. Send leg 2 only after leg 1 has been read.
- After a failure, assert `sock._io_refs == 0` and `sock.fileno() == -1`. This shows the socket is closed.
- Patch the DLL loader to test the logic without `secur32.dll`.

## Typing Under Strict Checkers

- Use `ConnectionCls: Any`. A type checker rejects a plain class assignment, because `host` is a property on the subclass.
- Guard `resp.headers` with `if resp.headers is not None`.
- Use `typing.override` on overridden methods.

## Alternatives Checked

| Option                                                             | Result                                                                                                |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| `requests-negotiate-sspi` or `requests-kerberos` on `Session.auth` | Same mechanism as `Session.auth`. Fails for HTTPS through a proxy, verified with a custom `AuthBase`. |
| `HTTPAdapter.proxy_headers()` returning a token                    | Token cached once per `ProxyManager`. Expires. Cannot answer a 2-leg NTLM challenge.                  |
| `pyspnego` with `sspilib` and `cryptography`                       | Provides tokens. Still needs the tunnel override and WinHTTP discovery. Adds five packages.           |
| `px-proxy`                                                         | Separate local process with 17 packages.                                                              |
| Standard library `ctypes` with the tunnel override                 | No new dependencies. About 150 lines. Used in the project.                                            |

