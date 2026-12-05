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


PRIVATE = [ipaddress.ip_network(n) for n in ("192.168.0.0/16", "10.0.0.0/8", "172.16.0.0/12")]
# виртуальные адаптеры (Hyper-V, WSL, VirtualBox, VMware, Docker) и VPN — телефону там делать нечего,
# а в сеть VPN сервер открывать нельзя
VIRTUAL = ("vethernet", "virtualbox", "vmware", "wsl", "docker", "hyper-v", "loopback", "tailscale", "bluetooth",
           "proxy", "vpn", "tun", "tap", "wireguard", "openvpn", "amnezia", "outline", "zerotier", "hamachi")


def lan_ips() -> list[str]:
    """Адреса ПК в домашней сети и в раздаче с телефона (только частные диапазоны, только включённые адаптеры)."""
    stats = psutil.net_if_stats()
    out: list[str] = []
    for name, addrs in psutil.net_if_addrs().items():
        st = stats.get(name)
        if not st or not st.isup or any(v in name.lower() for v in VIRTUAL):
            continue
        for a in addrs:
            try:
                if a.family.name != "AF_INET":
                    continue
                ip = ipaddress.ip_address(a.address)
                if any(ip in n for n in PRIVATE) and ip not in CGNAT:
                    out.append(a.address)
            except ValueError:
                continue
    return sorted(set(out))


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
