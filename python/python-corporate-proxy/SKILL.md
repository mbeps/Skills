---
name: python-corporate-proxy
description: Use when Python requests, urllib, pip, or uv must reach the internet through a corporate forward proxy on Windows, including PAC or AutoConfigURL proxies, 407 Proxy Authentication Required, Negotiate, NTLM or Kerberos proxy auth without stored passwords, Basic proxy credentials with special characters, or ProxyError on HTTPS through a proxy.
---

# Python Corporate Proxy

## Overview

Two questions decide proxy behaviour:

1. **Address:** where is the proxy? It may be an environment variable, a static registry entry, or a PAC script (`AutoConfigURL`) that only WinHTTP can evaluate.
2. **Identity:** how does the client prove who it is? Either a Basic username and password, or the logged-on Windows user through SSPI (no secret).

`urllib` and `requests` handle static proxies and Basic credentials. They cannot run PAC scripts. They cannot authenticate HTTPS tunnels with Negotiate or NTLM without a custom connection class.

## When to Use

- `407 Proxy Authentication Required` or `requests.exceptions.ProxyError` on HTTPS
- `urllib.request.getproxies()` returns `{}`, but a browser reaches the internet (PAC)
- Proxy headers show `Negotiate` or `NTLM`, and no password may be stored
- A proxy password contains `@ : / # %` and the proxy URL breaks
- Stale `HTTPS_PROXY` values cause 407 errors or account lockouts

Not for: package index configuration without a proxy (see the `nexus-repository-configuration` skill).

## Decision Table

| Situation | Action | Reference |
|---|---|---|
| Static proxy, no auth | Set `session.proxies` or environment variables | [proxy-credentials.md](references/proxy-credentials.md) |
| PAC (`AutoConfigURL`) on Windows | Ask WinHTTP for the proxy for each URL | [windows-system-proxy.md](references/windows-system-proxy.md) |
| 407 Negotiate or NTLM, no secret allowed | Custom CONNECT tunnel using SSPI | [sspi-connect-tunnel.md](references/sspi-connect-tunnel.md) |
| 407 Basic, password required | Percent-encoded proxy URL | [proxy-credentials.md](references/proxy-credentials.md) |
| Error text or symptom | Diagnose with probes | [troubleshooting.md](references/troubleshooting.md) |

## Quick Reference

- `urllib.request.getproxies()` reads the registry only when `ProxyEnable=1`. It never runs PAC.
- `Session.auth` acts on the origin request, not on the `CONNECT` request. A 407 on an HTTPS URL raises `ProxyError` before any response hook runs.
- Encode the user and the password with `quote(value, safe="")`.
- Environment proxies overwrite `session.proxies` unless `session.trust_env = False`. `trust_env = False` also ignores `REQUESTS_CA_BUNDLE`, so pass `verify=` explicitly when a corporate CA bundle is needed.
- Never print or log `session.proxies`. It contains the password.
- Never cache an SSPI token across TCP connections.

## Common Mistakes

| Mistake | Fix |
|---|---|
| Using `requests-negotiate-sspi` or `requests-kerberos` for HTTPS through a proxy | Their auth runs on `Session.auth`, which never sees the CONNECT 407. Override `_tunnel()` instead. |
| Keeping `PROXY_USERNAME` and `PROXY_PASSWORD` in `.env` | Use integrated auth, or prompt for the password at runtime. |
| `quote(password)` with the default `safe="/"` | Pass `safe=""`. A raw `/` ends the URL authority early. |
| Proxy URL that starts with `https://` | Use `http://`. urllib3 needs an `http://` proxy URL even for HTTPS targets. |

## Verified on 2026-11-23

On the Commerzbank workstation, the registry had `ProxyEnable=0` and an `AutoConfigURL`. WinHTTP resolved `https://pypi.org` to `pxvip02.intranet.commerzbank.com:8080`. An SSPI Negotiate tunnel with no credentials returned HTTP 200. The proxy answered 407 with `Negotiate`, `NTLM` and `Basic`. The tested stack was Python 3.14.8, requests 2.32.5 and urllib3 2.6.3. Binding code is in [sspi-connect-tunnel.md](references/sspi-connect-tunnel.md).

