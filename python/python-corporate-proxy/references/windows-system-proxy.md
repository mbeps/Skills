# Reading the Windows System Proxy

## Sources of Proxy Settings

| Source                                                 | `urllib.request`               | `requests`                      | Notes                                                                                      |
| ------------------------------------------------------ | ------------------------------ | ------------------------------- | ------------------------------------------------------------------------------------------ |
| `HTTP_PROXY`, `HTTPS_PROXY`, `NO_PROXY` (environment)  | Yes                            | Yes, when `trust_env` is `True` | Lowercase names are preferred. `HTTP_PROXY` is ignored when `REQUEST_METHOD` is set (CGI). |
| Registry `ProxyEnable`, `ProxyServer`, `ProxyOverride` | Yes, only when `ProxyEnable=1` | Yes, through urllib             | Static proxy only.                                                                         |
| Registry `AutoConfigURL` (PAC)                         | No                             | No                              | Needs WinHTTP or a PAC evaluator.                                                          |
| Registry `AutoDetect` (WPAD)                           | No                             | No                              | Needs WinHTTP.                                                                             |

Registry key: `HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings`.

Check the settings from PowerShell or cmd:

```
reg query "HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings" /v ProxyEnable
reg query "HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings" /v AutoConfigURL
```

Check what Python sees:

```python
import urllib.request

print(urllib.request.getproxies())           # environment first, then registry
print(urllib.request.getproxies_registry())  # {} when ProxyEnable=0, even with AutoConfigURL
```

Python's documentation confirms that `getproxies()` checks the environment first, then the Windows registry. The `{}` result with `ProxyEnable=0` was observed on the workstation.

## WinHTTP Resolution Order

1. Explicit PAC URL (`lpszAutoConfigUrl`) through `WINHTTP_AUTOPROXY_CONFIG_URL` (`0x2`).
2. WPAD (`fAutoDetect`) through `WINHTTP_AUTOPROXY_AUTO_DETECT` (`0x1`), with `DHCP | DNS_A` (`0x3`).
3. Static `lpszProxy`, unless `lpszProxyBypass` matches the host.

Rules:

- A PAC result of `DIRECT` (access type `1`) means connect without a proxy. Do not fall back to static settings.
- WPAD often fails with error `12180` (`ERROR_WINHTTP_AUTODETECTION_FAILED`) on corporate LANs, even when `fAutoDetect` is set. Try the PAC URL first.
- `fAutoLogonIfChallenged=1` lets the PAC download use the logged-on user's credentials.
- A PAC result can contain several entries, such as `PROXY a:8080; PROXY b:8080; DIRECT`, or scheme-tagged entries such as `https=a:8080;http=b:8080`. Select the entry for the target scheme.

## Minimal ctypes Reference

Condensed from the project implementation (`src/proxy/windows.py`). It returns `host:port` for one URL, or `None` for `DIRECT`. It does not handle WPAD or bypass lists.

```python
import ctypes


class IEProxyConfig(ctypes.Structure):  # WINHTTP_CURRENT_USER_IE_PROXY_CONFIG
    _fields_ = [
        ("fAutoDetect", ctypes.c_int32),
        ("lpszAutoConfigUrl", ctypes.c_void_p),  # raw heap pointer, freed with GlobalFree
        ("lpszProxy", ctypes.c_void_p),
        ("lpszProxyBypass", ctypes.c_void_p),
    ]


class AutoProxyOptions(ctypes.Structure):  # WINHTTP_AUTOPROXY_OPTIONS, 32 bytes on x64
    _fields_ = [
        ("dwFlags", ctypes.c_uint32),
        ("dwAutoDetectFlags", ctypes.c_uint32),
        ("lpszAutoConfigUrl", ctypes.c_wchar_p),
        ("lpvReserved", ctypes.c_void_p),
        ("dwReserved", ctypes.c_uint32),
        ("fAutoLogonIfChallenged", ctypes.c_int32),
    ]


class ProxyInfo(ctypes.Structure):  # WINHTTP_PROXY_INFO, 24 bytes on x64
    _fields_ = [
        ("dwAccessType", ctypes.c_uint32),
        ("lpszProxy", ctypes.c_void_p),
        ("lpszProxyBypass", ctypes.c_void_p),
    ]


winhttp = ctypes.WinDLL("winhttp")
kernel32 = ctypes.WinDLL("kernel32")
kernel32.GlobalFree.argtypes = [ctypes.c_void_p]
kernel32.GlobalFree.restype = ctypes.c_void_p
winhttp.WinHttpOpen.argtypes = [ctypes.c_wchar_p, ctypes.c_uint32, ctypes.c_wchar_p, ctypes.c_wchar_p, ctypes.c_uint32]
winhttp.WinHttpOpen.restype = ctypes.c_void_p
winhttp.WinHttpGetProxyForUrl.argtypes = [ctypes.c_void_p, ctypes.c_wchar_p, ctypes.POINTER(AutoProxyOptions), ctypes.POINTER(ProxyInfo)]
winhttp.WinHttpGetProxyForUrl.restype = ctypes.c_int32
winhttp.WinHttpGetIEProxyConfigForCurrentUser.argtypes = [ctypes.POINTER(IEProxyConfig)]
winhttp.WinHttpGetIEProxyConfigForCurrentUser.restype = ctypes.c_int32
winhttp.WinHttpCloseHandle.argtypes = [ctypes.c_void_p]
winhttp.WinHttpCloseHandle.restype = ctypes.c_int32


def read_wstr(ptr: int | None) -> str:
    return ctypes.wstring_at(ptr).strip() if ptr else ""


def free(*ptrs: int | None) -> None:
    for ptr in ptrs:
        if ptr:
            kernel32.GlobalFree(ctypes.c_void_p(ptr))


def pac_proxy(target_url: str) -> str | None:
    cfg = IEProxyConfig()
    if not winhttp.WinHttpGetIEProxyConfigForCurrentUser(ctypes.pointer(cfg)):
        return None
    try:
        pac_url = read_wstr(cfg.lpszAutoConfigUrl)
    finally:
        free(cfg.lpszAutoConfigUrl, cfg.lpszProxy, cfg.lpszProxyBypass)
    if not pac_url:
        return None
    session = winhttp.WinHttpOpen("python-corporate-proxy/1.0", 1, None, None, 0)  # 1 = NO_PROXY
    if not session:
        return None
    try:
        opts = AutoProxyOptions(dwFlags=0x2, lpszAutoConfigUrl=pac_url, fAutoLogonIfChallenged=1)
        info = ProxyInfo()
        if not winhttp.WinHttpGetProxyForUrl(ctypes.c_void_p(session), target_url, ctypes.pointer(opts), ctypes.pointer(info)):
            return None
        try:
            if info.dwAccessType != 3:  # 3 = NAMED_PROXY
                return None
            return read_wstr(info.lpszProxy).split(";")[0]
        finally:
            free(info.lpszProxy, info.lpszProxyBypass)
    finally:
        winhttp.WinHttpCloseHandle(ctypes.c_void_p(session))
```

Verified on the workstation: `pac_proxy("https://pypi.org")` resolved to `pxvip02.intranet.commerzbank.com:8080`.

## ctypes Pitfalls

- Declare WinHTTP heap-pointer struct fields as `c_void_p`. A `c_wchar_p` field converts to `str` on access, so the raw pointer is lost and `GlobalFree` cannot run.
- Set `argtypes` and `restype` on every function. Without them, 64-bit pointers can be truncated to 32-bit integers.
- `ctypes.wintypes.HINTERNET` does not exist in Python 3.14. Use `c_void_p`.
- `ctypes.c_ulong` is 8 bytes on Linux and 4 bytes on Windows. Use fixed-width types (`c_uint32`, `c_int32`, `c_size_t`) so the code type-checks on both.
- Load DLLs with `getattr(ctypes, "WinDLL", None)` so the module imports on non-Windows CI.
- Scheme-tagged PAC results (`https=...`) must be matched to the target scheme. Taking the first entry can select an HTTP-only proxy for an HTTPS URL.

