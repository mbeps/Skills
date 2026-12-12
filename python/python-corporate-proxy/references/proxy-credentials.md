# Manual Proxy Credentials (Basic Auth)

Use this path only when integrated (SSPI) auth is unavailable and a password must be supplied.

## Build the Proxy URL

Format: `http://USER:PASSWORD@HOST:PORT`. Percent-encode the user and the password with `safe=""`.

```python
from urllib.parse import quote

user = quote("COMSI_ID", safe="")
password = quote("p@ss:w/rd#%+", safe="")  # -> p%40ss%3Aw%2Frd%23%25%2B
proxy_url = f"http://{user}:{password}@pxvip02.intranet.commerzbank.com:8080"
```

- The default `safe="/"` leaves a raw `/` in place. The URL parser then ends the authority early, and the password is cut short.
- `@`, `:`, `#`, `%`, `?` and `+` are encoded by `quote` in both modes. Use `safe=""` to encode `/` as well.
- Do not put a colon in the user name. RFC 7617 does not allow it in a Basic user-id.

## requests

```python
import requests

session = requests.Session()
session.trust_env = False  # otherwise HTTP_PROXY and registry values overwrite session.proxies
session.proxies = {"http": proxy_url, "https": proxy_url}
response = session.get("https://pypi.org/simple/", timeout=60)
session.close()
```

requests documents that environment proxies overwrite values set on `session.proxies`. Setting `trust_env = False` prevents that. Alternatively, pass `proxies=` on every call.

## urllib

urllib's `ProxyHandler` reads `user:password@` from the proxy URL and sends `Proxy-Authorization: Basic`.

```python
import urllib.request

opener = urllib.request.build_opener(urllib.request.ProxyHandler({"https": proxy_url}))
with opener.open("https://pypi.org/simple/", timeout=60) as response:
    body = response.read()
```

Passing `ProxyHandler({})` disables environment proxies entirely. The standard library documentation shows this pattern.

## Keeping the Secret Out of Files and Logs

- Do not store the password in `.env`, source code, or shell history. A gitignored `.env` is still plain text on disk.
- Prompt at runtime with `getpass.getpass()` and keep the value in memory only.
- Do not print or log `session.proxies`, `proxy_url`, or the request object.
- If a stored secret is unavoidable, use the Windows Credential Manager. This is not verified in this project.
- Basic auth over an `http://` proxy URL sends the credential base64-encoded, not encrypted, to the proxy. Use it only on a trusted network.

## Other Tools

- pip reads `proxy = http://user:password@host:port` from `pip.ini`. See the `nexus-repository-configuration` skill for the encoding rules.
- uv honours `HTTP_PROXY` and `HTTPS_PROXY`, and needs `native-tls` on corporate networks.

