# Troubleshooting Corporate Proxy Errors

## Probes

Check the proxy challenge without credentials:

```
curl.exe -v -I -x http://pxvip02.intranet.commerzbank.com:8080 https://pypi.org
```

Expect `407` with `Proxy-Authenticate` lines.

Check integrated auth with curl:

```
curl.exe -v -I -x http://pxvip02.intranet.commerzbank.com:8080 --proxy-negotiate -U : https://pypi.org
```

Expect `200 Connection established`. The curl build on the workstation (Schannel) does not support `--proxy-ntlm`. Use `--proxy-negotiate`.

A successful tunnel does not prove the TLS step. Schannel can still fail on certificate revocation after the tunnel opens.

Do not treat the PowerShell `Invoke-WebRequest -UseDefaultCredentials` result as a success signal. On the workstation it returned the proxy login page (`Firewall Authentication`).

Check the Python view of the proxy:

```python
import urllib.request

print(urllib.request.getproxies_registry())  # {} means ProxyEnable=0
```

## Symptom Lookup

| Symptom                                                                               | Likely cause                                         | Fix                                                                                                     |
| ------------------------------------------------------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `ProxyError`, `Tunnel connection failed: 407`                                         | Auth is not sent on `CONNECT`                        | Use the SSPI tunnel, or a percent-encoded Basic URL                                                     |
| `getproxies()` returns `{}` but a browser works                                       | PAC only                                             | Resolve through WinHTTP                                                                                 |
| `getproxies()` returns an old password                                                | Stale `HTTP_PROXY` or `HTTPS_PROXY`                  | Remove the variable. Check for account lockout.                                                         |
| `ConnectionError` or `ProtocolError` instead of `ProxyError`                          | `_tunnel()` did not call `self.close()`              | Close the connection on every failure                                                                   |
| `NameResolutionError` for the proxy host                                              | Off the corporate network or VPN, or wrong host      | Check DNS for the proxy name and the VPN state                                                          |
| `ProxyError` that mentions HTTP only                                                  | Proxy URL uses `https://`                            | Use `http://` for the proxy URL                                                                         |
| `SEC_E_INSUFFICIENT_MEMORY` (`0x80090321`)                                            | Fixed output buffer too small                        | Use `ISC_REQ_ALLOCATE_MEMORY`                                                                           |
| Negotiate fails, NTLM works                                                           | SPN not registered in Active Directory               | Expected. SSPI downgrades to NTLM. Handle the 2-leg challenge.                                          |
| WinHTTP error `12180`                                                                 | WPAD discovery failed                                | Expected when a PAC exists. Try the PAC URL first.                                                      |
| curl: `CRYPT_E_NO_REVOCATION_CHECK` (`0x80092012`) after `200 Connection established` | Schannel cannot check revocation through the network | Not a proxy authentication failure. Do not disable TLS verification in new code without owner approval. |
| `InsecureRequestWarning`                                                              | `verify=False`                                       | Only acceptable where the project already requires it. Do not add it elsewhere.                         |
| `AttributeError: ... HINTERNET`                                                       | `ctypes.wintypes` lacks the type                     | Use `c_void_p`                                                                                          |
| Access violation or pointer truncation                                                | `argtypes` or `restype` not set                      | Declare both on every WinHTTP and SSPI function                                                         |
| `Invalid PROXY_MODE` or configuration error                                           | Unknown mode string                                  | Use `none`, `basic`, or `windows` in the project settings                                               |

## Checklist Before Changing Code

1. Run the `curl.exe` probe. Confirm whether the proxy asks for `Negotiate`, `NTLM`, or `Basic`.
2. Run the `getproxies()` check. Confirm whether the proxy comes from PAC or from the environment.
3. Find the exception type. `ProxyError` means the tunnel failed. `ConnectionError` means the tunnel setup needs `self.close()`.
4. Change one thing and rerun the probe.

