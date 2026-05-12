"""
utils/platform_detector.py
Détecte automatiquement la plateforme à partir d'une URL.
Plateformes supportées : YouTube, Twitch, Kick, Instagram, Facebook, TikTok
"""

import re
from urllib.parse import urlparse


PLATFORM_PATTERNS = {
    "youtube": [
        r"youtube\.com/watch",
        r"youtu\.be/",
        r"youtube\.com/shorts",
        r"youtube\.com/live",
        r"youtube\.com/playlist",
    ],
    "twitch": [
        r"twitch\.tv/videos/",
        r"twitch\.tv/[^/]+/clip/",
        r"clips\.twitch\.tv/",
    ],
    "kick": [
        r"kick\.com/",
    ],
    "instagram": [
        r"instagram\.com/reel/",
        r"instagram\.com/p/",
        r"instagram\.com/tv/",
    ],
    "facebook": [
        r"facebook\.com/reel/",
        r"facebook\.com/.+/videos/",
        r"facebook\.com/watch",
        r"fb\.watch/",
        r"fb\.com/",
    ],
    "tiktok": [
        r"tiktok\.com/@[^/]+/video/",
        r"tiktok\.com/t/",
        r"vm\.tiktok\.com/",
    ],
}


def detect_platform(url: str) -> str:
    for platform, patterns in PLATFORM_PATTERNS.items():
        for pattern in patterns:
            if re.search(pattern, url, re.IGNORECASE):
                return platform
    return "unknown"


def is_playlist(url: str) -> bool:
    return "playlist" in url or "list=" in url


def is_short(url: str) -> bool:
    return bool(re.search(
        r"youtube\.com/shorts|instagram\.com/reel|tiktok\.com",
        url, re.IGNORECASE
    ))


def is_live_or_vod(url: str) -> bool:
    patterns = [r"twitch\.tv/videos/", r"youtube\.com/live"]
    return any(re.search(p, url, re.IGNORECASE) for p in patterns)


def normalize_url(url: str) -> str:
    parsed = urlparse(url)
    if "youtube" in parsed.netloc:
        if "watch" in parsed.path:
            from urllib.parse import parse_qs, urlencode
            params = parse_qs(parsed.query)
            clean_params = {}
            if "v" in params:
                clean_params["v"] = params["v"][0]
            if "list" in params:
                clean_params["list"] = params["list"][0]
            clean_query = urlencode(clean_params)
            return f"https://www.youtube.com/watch?{clean_query}"
    return url


if __name__ == "__main__":
    test_urls = [
        "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        "https://www.youtube.com/shorts/abc123",
        "https://www.twitch.tv/videos/123456789",
        "https://kick.com/xqc",
        "https://www.instagram.com/reel/DXpNvEBjZbx/",
        "https://www.facebook.com/reel/123456789",
        "https://www.tiktok.com/@user/video/123456789",
    ]
    for u in test_urls:
        print(f"{detect_platform(u):12s} | {u[:65]}")