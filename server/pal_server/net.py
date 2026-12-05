"""Поиск Tailscale-адреса ноута (100.64.0.0/10). Сервер слушает только его."""
from __future__ import annotations

import ipaddress
import shutil
import subprocess
from pathlib import Path

import psutil

CGNAT = ipaddress.ip_network("100.64.0.0/10")
TAILSCALE_EXE = Path(r"C:\Program Files\Tailscale\tailscale.exe")


def tailscale_ip() -> str | None:
    exe = str(TAILSCALE_EXE) if TAILSCALE_EXE.exists() else shutil.which("tailscale")
    if exe:
        try:
            out = subprocess.run(
                [exe, "ip", "-4"], capture_output=True, text=True, timeout=5,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            for line in out.stdout.split():
                if ipaddress.ip_address(line) in CGNAT:
                    return line
        except Exception:
            pass
    for addrs in psutil.net_if_addrs().values():
        for a in addrs:
            try:
                if a.family.name == "AF_INET" and ipaddress.ip_address(a.address) in CGNAT:
                    return a.address
            except ValueError:
                continue
    return None


def tailscale_dns_name() -> str | None:
    """MagicDNS-имя ноута (если включено) — переживает смену IP."""
    exe = str(TAILSCALE_EXE) if TAILSCALE_EXE.exists() else shutil.which("tailscale")
    if not exe:
        return None
    try:
        import json

        out = subprocess.run(
            [exe, "status", "--json"], capture_output=True, text=True, timeout=5,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        name = json.loads(out.stdout).get("Self", {}).get("DNSName", "")
        return name.rstrip(".") or None
    except Exception:
        return None
