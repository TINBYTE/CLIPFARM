"""
utils/platform_detector.py
Détecte automatiquement la plateforme à partir d'une URL.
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
}


def detect_platform(url: str) -> str:
    """
    Retourne la plateforme d'une URL : 'youtube', 'twitch', 'kick' ou 'unknown'.

    Args:
        url: URL de la vidéo

    Returns:
        Nom de la plateforme en minuscules

    Example:
        >>> detect_platform("https://www.youtube.com/watch?v=abc123")
        'youtube'
    """
    for platform, patterns in PLATFORM_PATTERNS.items():
        for pattern in patterns:
            if re.search(pattern, url, re.IGNORECASE):
                return platform
    return "unknown"


def is_playlist(url: str) -> bool:
    """Retourne True si l'URL est une playlist YouTube."""
    return "playlist" in url or "list=" in url


def is_live_or_vod(url: str) -> bool:
    """Retourne True si l'URL est un VOD Twitch ou un live YouTube."""
    patterns = [
        r"twitch\.tv/videos/",
        r"youtube\.com/live",
    ]
    return any(re.search(p, url, re.IGNORECASE) for p in patterns)


def normalize_url(url: str) -> str:
    """
    Normalise une URL YouTube (supprime les paramètres inutiles).
    Garde uniquement ?v= pour les vidéos, ?list= pour les playlists.
    """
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
    # Test rapide
    test_urls = [
        "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        "https://youtu.be/dQw4w9WgXcQ",
        "https://www.twitch.tv/videos/123456789",
        "https://kick.com/xqc",
        "https://www.youtube.com/playlist?list=PLabc123",
    ]
    for u in test_urls:
        print(f"{detect_platform(u):10s} | playlist={is_playlist(u)} | {u[:60]}")
