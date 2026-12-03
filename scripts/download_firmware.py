#!/usr/bin/env python3
"""按 firmware/sources.json 下载预制固件 .bin 到本地目录。

用法示例：
  python3 scripts/download_firmware.py
  python3 scripts/download_firmware.py --force
  python3 scripts/download_firmware.py --output public/static/firmware/images --timeout 30
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
DEFAULT_SOURCES = ROOT_DIR / "firmware" / "sources.json"
DEFAULT_OUTPUT = ROOT_DIR / "public" / "static" / "firmware" / "images"
USER_AGENT = "mpy-web-tool-firmware-downloader/1.0"


def sha256_file(file_path: Path) -> str:
    digest = hashlib.sha256()
    with file_path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def collect_urls(part: dict) -> list[str]:
    raw: list[str] = []
    if isinstance(part.get("urls"), list):
        raw.extend(part["urls"])
    if isinstance(part.get("url"), str):
        raw.append(part["url"])
    urls: list[str] = []
    for item in raw:
        if isinstance(item, str):
            trimmed = item.strip()
            if trimmed and trimmed not in urls:
                urls.append(trimmed)
    return urls


def derive_filename(part: dict, urls: list[str]) -> str:
    name = part.get("fileName")
    if isinstance(name, str) and name.strip():
        return name.strip()
    if not urls:
        raise ValueError("固件条目缺少 url 或 urls")
    basename = os.path.basename(urllib.parse.urlparse(urls[0]).path)
    if not basename.lower().endswith(".bin"):
        raise ValueError(f"无法从 URL 推断 .bin 文件名: {urls[0]}")
    return basename


def download_from_mirrors(urls: list[str], target: Path, expected_sha256: str | None, timeout: float) -> tuple[int, str]:
    errors: list[str] = []
    target.parent.mkdir(parents=True, exist_ok=True)
    temp_path = target.with_name(f"{target.name}.tmp")

    for index, url in enumerate(urls, start=1):
        print(f"  [{index}/{len(urls)}] 下载: {url}")
        req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                if getattr(resp, "status", 200) >= 400:
                    raise urllib.error.HTTPError(url, resp.status, "HTTP error", resp.headers, None)
                digest = hashlib.sha256()
                size = 0
                with temp_path.open("wb") as out:
                    while True:
                        chunk = resp.read(65536)
                        if not chunk:
                            break
                        out.write(chunk)
                        digest.update(chunk)
                        size += len(chunk)
            if size == 0:
                raise ValueError("下载到空文件")
            actual_sha256 = digest.hexdigest()
            if expected_sha256 and actual_sha256 != expected_sha256:
                raise ValueError(f"SHA-256 不一致（期望 {expected_sha256}，实际 {actual_sha256}）")
            temp_path.replace(target)
            return size, actual_sha256
        except Exception as exc:  # noqa: BLE001
            if temp_path.exists():
                temp_path.unlink(missing_ok=True)
            errors.append(f"{url} -> {exc}")
            print(f"  镜像失败: {exc}")

    raise RuntimeError(f"全部 {len(errors)} 个源下载失败: {errors[0] if errors else '无可用源'}")


def download_all(sources_path: Path, output_dir: Path, *, force: bool = False, timeout: float = 30.0) -> dict[str, int]:
    config = json.loads(sources_path.read_text(encoding="utf-8"))
    firmwares = config.get("firmwares") or []
    stats = {"downloaded": 0, "skipped": 0, "failed": 0}

    for fw in firmwares:
        fw_id = str(fw["id"])
        chip = str(fw["chip"]).lower()
        parts = fw.get("parts") or [
            {
                "url": fw.get("url"),
                "urls": fw.get("urls"),
                "fileName": fw.get("fileName"),
                "sha256": fw.get("sha256"),
            }
        ]
        for part in parts:
            urls = collect_urls(part)
            file_name = derive_filename(part, urls)
            expected_sha256 = str(part["sha256"]).strip().lower() if part.get("sha256") else None
            target = output_dir / chip / fw_id / file_name

            if not force and target.is_file() and target.stat().st_size > 0:
                if not expected_sha256 or sha256_file(target) == expected_sha256:
                    stats["skipped"] += 1
                    print(f"[跳过] {chip}/{fw_id}/{file_name} ({target.stat().st_size} B)")
                    continue

            print(f"[下载] {chip}/{fw_id}/{file_name}")
            try:
                size, digest = download_from_mirrors(urls, target, expected_sha256, timeout)
                stats["downloaded"] += 1
                print(f"[完成] {chip}/{fw_id}/{file_name} ({size} B, sha256={digest[:12]}…)")
            except Exception as exc:  # noqa: BLE001
                stats["failed"] += 1
                print(f"[失败] {chip}/{fw_id}/{file_name}: {exc}", file=sys.stderr)

    return stats


def main() -> int:
    parser = argparse.ArgumentParser(description="按 sources.json 下载预制固件 .bin 到指定目录")
    parser.add_argument("--sources", type=Path, default=DEFAULT_SOURCES, help="固件源 JSON 路径")
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT, help="固件保存根目录")
    parser.add_argument("--force", action="store_true", help="强制重新下载已存在的文件")
    parser.add_argument("--timeout", type=float, default=30.0, help="单次下载超时（秒）")
    args = parser.parse_args()

    stats = download_all(args.sources, args.output, force=args.force, timeout=args.timeout)
    print(f"完成：新下载 {stats['downloaded']} 个，已存在跳过 {stats['skipped']} 个，失败 {stats['failed']} 个")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
