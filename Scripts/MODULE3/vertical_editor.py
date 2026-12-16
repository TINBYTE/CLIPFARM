"""
Montage vertical (9:16 par défaut) et habillage des clips avec ffmpeg.

Réglages pris dans ``edit_settings`` (tous optionnels, valeurs par défaut = ancien rendu) :
- output_width / output_height : taille de sortie (1080x1920, 1080x1350, 1080x1080, 1920x1080…)
- fit : blur (fond flou) | bars (bandes) | crop (remplir en recadrant) | original (taille source)
- quality : high | standard | light (CRF 18 / 20 / 23)
- overlays : images et emojis ({path, x, y, w, opacity, start, end}) et textes
  ({text, x, y, font_size, color, bg_color, bold, start, end}) ; x/y = centre en fraction
  de l'image (0-1), w = largeur en fraction, start/end en secondes du clip rendu
- progress_bar : {enabled, color, height, position: top|bottom}
- zoom : {enabled, amount} (zoom lent sur toute la durée, ex. 0.08 = +8 %)
- fade : {enabled} (fondu d'entrée et de sortie, image et son)
- voice_volume, music_fade_in, music_fade_out, music_ducking, loudnorm
- voice_track : fichier son qui remplace celui de la vidéo (voix sans musique), même début et même durée que l'extrait
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

from config import (
    AUDIO_CODEC,
    BACKGROUND_MODE,
    BLUR_DOWNSCALE,
    BLUR_SIGMA,
    CRF,
    DEFAULT_MUSIC_VOLUME,
    DEFAULT_SPEED,
    PRESET,
    TARGET_FPS,
    TARGET_HEIGHT,
    TARGET_WIDTH,
    VIDEO_CODEC,
)

FIT_MODES = ('blur', 'bars', 'crop', 'original')
# Emojis : drawtext (Arial) les affiche en carrés. Un texte qui en contient est donc
# dessiné en PNG (Arial + Segoe UI Emoji en couleur) puis superposé comme une image.
_EMOJI_RE = re.compile(
    '[\U0001F000-\U0001FAFF\u2300-\u23FF\u2600-\u27BF\u2B00-\u2BFF\u2190-\u21FF'
    '\u3030\u303D\u3297\u3299\u203C\u2049\u2122\u2139\u24C2\u25AA-\u25FE'
    '\uFE0F\u200D\u20E3\U0001F1E6-\U0001F1FF\U000E0020-\U000E007F]+'
)
EMOJI_FONT = Path(r'C:\Windows\Fonts\seguiemj.ttf')


def strip_emoji(text: str) -> str:
    return re.sub(r'[ \t]{2,}', ' ', _EMOJI_RE.sub('', text or '')).strip()


def has_emoji(text: str) -> bool:
    return bool(_EMOJI_RE.search(text or ''))


QUALITY_CRF = {'high': 18, 'standard': CRF, 'light': 23}


def _ass_color(color: str) -> str:
    """#RRGGBB -> &H00BBGGRR (format couleur ASS)."""
    value = (color or '#FFFFFF').strip().lstrip('#')
    if len(value) != 6:
        value = 'FFFFFF'
    red, green, blue = value[0:2], value[2:4], value[4:6]
    return f"&H00{blue}{green}{red}"


def _drawtext_color(color, default: str) -> str:
    """#RRGGBB ou #RRGGBBAA -> 0xRRGGBB@alpha (format drawtext)."""
    value = str(color or default).strip().lstrip('#')
    if len(value) not in (6, 8) or any(c not in '0123456789abcdefABCDEF' for c in value):
        value = default.lstrip('#')
    alpha = int(value[6:8], 16) / 255 if len(value) == 8 else 1.0
    return f"0x{value[:6]}@{alpha:.2f}"


def _escape_filter_path(path_value: str | Path) -> str:
    """Chemin utilisable dans un filtre ffmpeg (deux-points échappés)."""
    return Path(path_value).resolve().as_posix().replace(':', '\\:')


def _atempo_chain(speed: float) -> str:
    speed = max(0.5, min(speed, 2.0))
    return f"atempo={speed:.5f}"


def _video_speed_chain(speed: float) -> str:
    speed = max(0.5, min(speed, 2.0))
    return f"setpts=PTS/{speed:.5f}"


def _even(value: float) -> int:
    return max(2, int(round(value / 2)) * 2)


def _num(value, default, low=None, high=None) -> float:
    try:
        value = float(value)
    except (TypeError, ValueError):
        value = float(default)
    if low is not None:
        value = max(low, value)
    if high is not None:
        value = min(high, value)
    return value


def _enable_expr(item: dict, duration: float) -> str:
    """enable='between(t,a,b)' pour un élément limité dans le temps ('' = tout le clip)."""
    start = _num(item.get('start'), 0, 0)
    end = item.get('end')
    end = _num(end, duration, 0) if end not in (None, '') else None
    if start <= 0 and (end is None or end >= duration - 1e-3):
        return ''
    if end is None:
        return f":enable='gte(t,{start:.3f})'"
    return f":enable='between(t,{start:.3f},{end:.3f})'"


TITLE_SIDE_MARGIN = 60
TITLE_MAX_LINES = 3
TITLE_BOX_PADDING = 18
TITLE_EDGE_MARGIN = 40  # titre aligné à gauche / à droite : distance du bord du cadre

FONT_DIR = Path(r'C:\Windows\Fonts')
# Polices proposées dans l'éditeur. MÊME TABLE que frontend/src/lib/textStyle.js.
# (fichier normal, fichier gras, largeur moyenne d'un caractère / taille : normal, gras)
# Largeurs mesurées avec Pillow sur un titre type, ramenées à la règle historique d'Arial (0.56).
FONTS = {
    'arial': ('arial.ttf', 'arialbd.ttf', 0.56, 0.59),
    'arial_black': ('ariblk.ttf', 'ariblk.ttf', 0.67, 0.67),
    'impact': ('impact.ttf', 'impact.ttf', 0.48, 0.48),
    'bahnschrift': ('bahnschrift.ttf', 'bahnschrift.ttf', 0.55, 0.58),
    'segoe': ('segoeui.ttf', 'segoeuib.ttf', 0.55, 0.58),
    'segoe_black': ('seguibl.ttf', 'seguibl.ttf', 0.61, 0.61),
    'verdana': ('verdana.ttf', 'verdanab.ttf', 0.63, 0.69),
    'trebuchet': ('trebuc.ttf', 'trebucbd.ttf', 0.55, 0.57),
    'georgia': ('georgia.ttf', 'georgiab.ttf', 0.56, 0.64),
    'comic': ('comic.ttf', 'comicbd.ttf', 0.58, 0.62),
    'courier': ('cour.ttf', 'courbd.ttf', 0.68, 0.68),
    'tahoma': ('tahoma.ttf', 'tahomabd.ttf', 0.55, 0.62),
}
# Polices qui contiennent l'arabe ; pour les autres, les mots arabes passent en Arial.
ARABIC_FONTS = {'arial', 'segoe', 'courier', 'tahoma'}
UPPERCASE_WIDTH = 1.15
ALIGNS = ('left', 'center', 'right')
ANIMATIONS_IN = ('none', 'fade', 'slide_up', 'slide_down', 'slide_left', 'slide_right', 'zoom', 'pop')
ANIMATIONS_OUT = ('none', 'fade', 'slide_up', 'slide_down', 'slide_left', 'slide_right', 'zoom')
_RTL = '\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF'
_RTL_RE = re.compile(f'[{_RTL}]')
_LTR_RE = re.compile('[A-Za-z\u00C0-\u024F\u0370-\u04FF]')
# Mots arabes consécutifs (avec espaces, ponctuation et chiffres entre eux) = un seul morceau.
_ARABIC_RUN_RE = re.compile(f'[{_RTL}]+(?:[\\s\u060C\u061B\u061F.,!?0-9\u0660-\u0669]+[{_RTL}]+)*')


def text_style(raw: dict | None, *, bold: bool, stroke: int) -> dict:
    """Options de style d'un texte (titre ou texte libre), bornées. ``bold``/``stroke`` = défauts."""
    raw = raw or {}
    return {
        'font': raw.get('font') if raw.get('font') in FONTS else 'arial',
        'bold': bool(raw.get('bold', bold)),
        'stroke_width': int(_num(raw.get('stroke_width'), stroke, 0, 20)),
        'stroke_color': str(raw.get('stroke_color') or '#000000'),
        'shadow': bool(raw.get('shadow')),
        'radius': int(_num(raw.get('radius'), 0, 0, 80)),
        'align': raw.get('align') if raw.get('align') in ALIGNS else 'center',
        'uppercase': bool(raw.get('uppercase')),
        'anim_in': raw.get('anim_in') if raw.get('anim_in') in ANIMATIONS_IN else 'none',
        'anim_out': raw.get('anim_out') if raw.get('anim_out') in ANIMATIONS_OUT else 'none',
        'anim_duration': _num(raw.get('anim_duration'), 0.4, 0.1, 2),
    }


def _font_path(font: str, bold: bool) -> Path:
    regular, bold_file, _, _ = FONTS.get(font, FONTS['arial'])
    path = FONT_DIR / (bold_file if bold else regular)
    return path if path.exists() else FONT_DIR / ('arialbd.ttf' if bold else 'arial.ttf')


def char_width(style: dict) -> float:
    """Largeur moyenne d'un caractère / taille de police (règle de retour à la ligne)."""
    _, _, regular, bold = FONTS.get(style['font'], FONTS['arial'])
    return (bold if style['bold'] else regular) * (UPPERCASE_WIDTH if style['uppercase'] else 1)


def wrap_title(text: str, font_size: int, width: int = TARGET_WIDTH, char_w: float = 0.56) -> list[str]:
    """Coupe le titre en lignes qui tiennent dans la largeur de sortie (même règle que l'aperçu)."""
    max_chars = max(8, int((width - 2 * TITLE_SIDE_MARGIN) / (font_size * char_w)))
    lines: list[str] = []
    current = ''
    for word in (text or '').split():
        candidate = f'{current} {word}'.strip()
        # Longueur en unités UTF-16, comme String.length dans l'aperçu : un emoji compte
        # pour 2 (≈ sa largeur réelle), et l'aperçu coupe les lignes au même endroit.
        if current and len(candidate.encode('utf-16-le')) // 2 > max_chars:
            lines.append(current)
            current = word
        else:
            current = candidate
    if current:
        lines.append(current)
    if len(lines) > TITLE_MAX_LINES:
        lines = lines[:TITLE_MAX_LINES]
        lines[-1] = lines[-1].rstrip(' .,;:') + '…'
    return lines


def _text_file(content: str) -> Path:
    """Texte passé par fichier (textfile) : pas d'échappement, multi-ligne et arabe sans souci."""
    folder = Path(tempfile.gettempdir()) / 'clipfarm'
    folder.mkdir(exist_ok=True)
    path = folder / f"text_{hashlib.sha1(content.encode('utf-8')).hexdigest()[:16]}.txt"
    path.write_text(content, encoding='utf-8')
    return path


def _rgba(color, default: str) -> tuple[int, int, int, int]:
    """#RRGGBB ou #RRGGBBAA -> (r, g, b, a) pour Pillow (même règle que _drawtext_color)."""
    value = str(color or default).strip().lstrip('#')
    if len(value) not in (6, 8) or any(c not in '0123456789abcdefABCDEF' for c in value):
        value = default.lstrip('#')
    alpha = int(value[6:8], 16) if len(value) == 8 else 255
    return int(value[0:2], 16), int(value[2:4], 16), int(value[4:6], 16), alpha


def _rgba_hex(color, default: str) -> str:
    red, green, blue, alpha = _rgba(color, default)
    return f'#{red:02x}{green:02x}{blue:02x}{alpha:02x}'


def shadow_metrics(font_size: int) -> tuple[int, int, int]:
    """Ombre portée : (décalage, flou, marge ajoutée autour de l'image)."""
    offset = max(2, round(font_size * 0.05))
    blur = max(1, round(font_size * 0.06))
    return offset, blur, offset + 2 * blur


def _line_runs(line: str, split_arabic: bool) -> list[tuple[str, str]]:
    """Ligne -> morceaux (texte, 'text' | 'arabic' | 'emoji') dans l'ordre d'affichage."""
    runs: list[tuple[str, str]] = []
    # Groupe capturant : les morceaux d'indice impair sont les emojis.
    for index, part in enumerate(re.split(f'({_EMOJI_RE.pattern})', line)):
        if not part:
            continue
        if index % 2:
            if part.strip('\uFE0F\u200D'):  # sélecteurs/jointures orphelins : rien à dessiner
                runs.append((part, 'emoji'))
        elif split_arabic:
            for sub_index, sub in enumerate(re.split(f'({_ARABIC_RUN_RE.pattern})', part)):
                if sub:
                    runs.append((sub, 'arabic' if sub_index % 2 else 'text'))
        else:
            runs.append((part, 'text'))
    # Ligne de droite à gauche (première lettre forte arabe/hébreu) : morceaux inversés.
    # L'intérieur de chaque morceau est ordonné par raqm.
    first_rtl, first_ltr = _RTL_RE.search(line), _LTR_RE.search(line)
    if first_rtl and (not first_ltr or first_rtl.start() < first_ltr.start()):
        runs.reverse()
    return runs


def render_text_image(
    lines: list[str],
    font_size: int,
    fontfile: str | Path,
    color,
    box_color=None,
    padding: int = 0,
    border: int = 0,
    line_spacing: int = 0,
    *,
    border_color='#000000d9',
    shadow: bool = False,
    radius: int = 0,
    align: str = 'center',
    arabic_fontfile: str | Path | None = None,
    variation: str | None = None,
) -> Path | None:
    """Texte -> PNG transparent, équivalent visuel de drawtext, avec emojis en couleur.

    Le texte est écrit avec ``fontfile``, les mots arabes avec ``arabic_fontfile`` (police
    de secours), les emojis avec Segoe UI Emoji. ``box_color`` : fond derrière tout le bloc
    (comme box=1:boxborderw=padding), coins arrondis de ``radius`` px. ``border`` : contour
    du texte (comme borderw). ``shadow`` : ombre portée, qui agrandit l'image de
    shadow_metrics()[2] px de chaque côté. None si Pillow ou les polices manquent.
    """
    lines = [line for line in (lines or []) if line.strip()]
    if not lines or not EMOJI_FONT.exists() or not Path(fontfile).exists():
        return None
    try:
        from PIL import Image, ImageDraw, ImageFilter, ImageFont
    except ImportError:
        return None

    text_font = ImageFont.truetype(str(fontfile), font_size)
    if variation:
        try:
            text_font.set_variation_by_name(variation)
        except Exception:
            pass
    arabic_font = text_font
    if arabic_fontfile and Path(arabic_fontfile).exists() and Path(arabic_fontfile) != Path(fontfile):
        arabic_font = ImageFont.truetype(str(arabic_fontfile), font_size)
    emoji_font = ImageFont.truetype(str(EMOJI_FONT), font_size)
    fonts = {'text': text_font, 'arabic': arabic_font, 'emoji': emoji_font}
    ascent, descent = text_font.getmetrics()
    line_h = ascent + descent

    layout = []
    for line in lines:
        runs = [(part, kind, fonts[kind].getlength(part)) for part, kind in _line_runs(line, arabic_font is not text_font)]
        layout.append((runs, sum(width for _, _, width in runs)))

    border = max(0, int(border))
    pad = max(0, int(padding))
    margin = shadow_metrics(font_size)[2] if shadow else 0
    inner_w = int(max(width for _, width in layout) + 0.999)
    block_w = inner_w + 2 * border
    block_h = len(layout) * line_h + (len(layout) - 1) * line_spacing + 2 * border
    size = (block_w + 2 * (pad + margin), block_h + 2 * (pad + margin))

    text_mask = Image.new('L', size, 0)
    stroke_mask = Image.new('L', size, 0)
    emoji_layer = Image.new('RGBA', size, (0, 0, 0, 0))
    draw_text, draw_stroke, draw_emoji = ImageDraw.Draw(text_mask), ImageDraw.Draw(stroke_mask), ImageDraw.Draw(emoji_layer)

    left = margin + pad + border
    y = margin + pad + border
    for runs, line_w in layout:
        free = inner_w - line_w
        x = left + {'left': 0, 'right': free}.get(align, free / 2)
        baseline = y + ascent
        for part, kind, width in runs:
            font = fonts[kind]
            if kind == 'emoji':
                draw_emoji.text((x, baseline), part, font=font, anchor='ls', embedded_color=True)
            else:
                draw_text.text((x, baseline), part, font=font, anchor='ls', fill=255)
                if border:
                    draw_stroke.text((x, baseline), part, font=font, anchor='ls', fill=255,
                                     stroke_width=border, stroke_fill=255)
            x += width
        y += line_h + line_spacing

    def tinted(mask, rgba):
        layer = Image.new('RGBA', size, rgba[:3] + (0,))
        layer.putalpha(mask.point(lambda v: v * rgba[3] // 255))
        return layer

    glyphs = Image.new('RGBA', size, (0, 0, 0, 0))
    if border:
        glyphs = Image.alpha_composite(glyphs, tinted(stroke_mask, _rgba(border_color, '#000000d9')))
    glyphs = Image.alpha_composite(glyphs, tinted(text_mask, _rgba(color, '#FFFFFF')))
    glyphs = Image.alpha_composite(glyphs, emoji_layer)

    image = Image.new('RGBA', size, (0, 0, 0, 0))
    box = _rgba(box_color, '#00000000') if box_color else None
    if box and box[3]:
        corner = min(int(radius), (size[1] - 2 * margin) // 2)
        ImageDraw.Draw(image).rounded_rectangle(
            (margin, margin, size[0] - margin - 1, size[1] - margin - 1), radius=corner, fill=box)
    if shadow:
        offset, blur, _ = shadow_metrics(font_size)
        shade = Image.new('L', size, 0)
        shade.paste(glyphs.getchannel('A').point(lambda v: int(v * 0.7)), (offset, offset))
        image = Image.alpha_composite(image, tinted(shade.filter(ImageFilter.GaussianBlur(blur)), (0, 0, 0, 255)))
    image = Image.alpha_composite(image, glyphs)

    folder = Path(tempfile.gettempdir()) / 'clipfarm'
    folder.mkdir(exist_ok=True)
    key = json.dumps([lines, font_size, str(fontfile), str(color), str(box_color), padding, border, line_spacing,
                      str(border_color), shadow, radius, align, str(arabic_fontfile), variation])
    path = folder / f"textimg_{hashlib.sha1(key.encode('utf-8')).hexdigest()[:16]}.png"
    image.save(path)
    return path


def _fonts(edit_settings: dict) -> tuple[str, str]:
    fontfile = edit_settings.get('fontfile') or r'C:\Windows\Fonts\arial.ttf'
    bold_fontfile = edit_settings.get('bold_fontfile') or r'C:\Windows\Fonts\arialbd.ttf'
    if not Path(bold_fontfile).exists():
        bold_fontfile = fontfile
    return fontfile, bold_fontfile


def _overlay_has_box(item: dict) -> bool:
    bg = str(item.get('bg_color') or '#00000000')
    return len(bg.lstrip('#')) != 8 or not bg.lower().endswith('00')


def title_style(edit_settings: dict) -> dict:
    return text_style(edit_settings.get('title_style'), bold=False, stroke=0)


def overlay_style(item: dict) -> dict:
    return text_style(item, bold=item.get('bold', True), stroke=0 if _overlay_has_box(item) else 3)


def _needs_image(text: str, style: dict, legacy: dict) -> bool:
    """PNG nécessaire : emojis, ou une option que drawtext ne sait pas faire."""
    keys = ('font', 'bold', 'stroke_width', 'stroke_color', 'shadow', 'radius', 'align', 'anim_in', 'anim_out')
    return has_emoji(text) or any(style[k] != legacy[k] for k in keys)


def _styled_png(lines, size, style, color, box_color, padding, line_spacing, max_w):
    """PNG d'un texte stylé, réduit s'il dépasse ``max_w`` -> {path, w, h, margin, pad} ou None."""
    from PIL import Image
    variation = 'Bold' if style['font'] == 'bahnschrift' and style['bold'] else None
    arabic = None if style['font'] in ARABIC_FONTS else _font_path('arial', style['bold'])
    path = render_text_image(
        lines, size, _font_path(style['font'], style['bold']), color,
        box_color=box_color, padding=padding, border=style['stroke_width'], line_spacing=line_spacing,
        border_color=style['stroke_color'] if 'stroke_color' in style else '#000000d9',
        shadow=style['shadow'], radius=style['radius'], align=style['align'],
        arabic_fontfile=arabic, variation=variation,
    )
    if not path:
        return None
    margin = shadow_metrics(size)[2] if style['shadow'] else 0
    with Image.open(path) as image:
        width, height = image.size
        ratio = min(1.0, max_w / width)
        if ratio < 1:
            width, height = max(2, int(width * ratio)), max(2, int(height * ratio))
            path = path.with_name(f'{path.stem}_{width}.png')
            image.resize((width, height), Image.LANCZOS).save(path)
    return {'path': str(path), 'w': width, 'h': height, 'margin': margin * ratio, 'pad': padding * ratio}


def prepare_text_images(edit_settings: dict, out_size: tuple[int, int]) -> list[dict]:
    """Titre et textes libres à dessiner en PNG (emojis ou styles avancés).

    Chaque entrée : {key: 'title' | 'text_<i>', path, w, h, cx, cy (centre au repos, px),
    style, start, end}. Les autres textes restent en drawtext.
    """
    out_w, out_h = out_size
    result = []
    title_text = str(edit_settings.get('title_text') or '').strip()
    t_style = title_style(edit_settings)
    if t_style['uppercase']:
        title_text = title_text.upper()
    if edit_settings.get('title_enabled') and title_text and _needs_image(title_text, t_style, text_style({}, bold=False, stroke=0)):
        size = max(16, min(160, int(edit_settings.get('title_font_size') or 52)))
        lines = wrap_title(title_text, size, out_w, char_width(t_style))
        png = _styled_png(
            lines, size, t_style, edit_settings.get('title_color') or '#FFFFFF',
            _rgba_hex(edit_settings.get('title_bg_color'), '#000000cc'), TITLE_BOX_PADDING,
            int(size * 0.2) if len(lines) > 1 else 0, out_w - 2 * 16,
        )
        if png:
            top = max(16, int(edit_settings.get('title_position_y', 50))) - png['pad'] - png['margin']
            if t_style['align'] == 'left':
                cx = TITLE_EDGE_MARGIN - png['margin'] + png['w'] / 2
            elif t_style['align'] == 'right':
                cx = out_w - TITLE_EDGE_MARGIN + png['margin'] - png['w'] / 2
            else:
                cx = out_w / 2
            raw = edit_settings.get('title_style') or {}
            result.append({**png, 'key': 'title', 'cx': cx, 'cy': top + png['h'] / 2, 'style': t_style,
                           'start': raw.get('start'), 'end': raw.get('end')})
    for index, item in enumerate(edit_settings.get('text_overlays') or []):
        style = overlay_style(item)
        text = str(item.get('text') or '').strip()
        if style['uppercase']:
            text = text.upper()
        legacy = text_style({}, bold=style['bold'], stroke=0 if _overlay_has_box(item) else 3)
        if not text or not _needs_image(text, style, legacy):
            continue
        size = int(_num(item.get('font_size'), 64, 16, 220))
        boxed = _overlay_has_box(item)
        if 'stroke_color' not in item:
            style['stroke_color'] = '#000000d9'  # contour historique : noir à 85 %
        png = _styled_png(
            text.split('\n'), size, style, item.get('color') or '#FFFFFF',
            _rgba_hex(item.get('bg_color'), '#000000b3') if boxed else None,
            max(8, size // 4) if boxed else 0, int(size * 0.15), out_w * 1.5,
        )
        if png:
            result.append({**png, 'key': f'text_{index}', 'style': style,
                           'cx': _num(item.get('x'), 0.5, -0.5, 1.5) * out_w,
                           'cy': _num(item.get('y'), 0.3, -0.5, 1.5) * out_h,
                           'start': item.get('start'), 'end': item.get('end')})
    return result


def _text_image_steps(current: str, info: dict, total: float, out_w: int, out_h: int, nxt) -> tuple[list[str], str]:
    """Superpose un texte en PNG, avec ses animations d'entrée / de sortie."""
    style = info['style']
    start = _num(info.get('start'), 0, 0, total)
    end = info.get('end')
    end = total if end in (None, '') else _num(end, total, start, total)
    dur = min(style['anim_duration'], max(0.05, end - start) / 2)
    a_in, a_out = style['anim_in'], style['anim_out']
    p = f'clip((t-{start:.3f})/{dur:.3f},0,1)'          # 0 -> 1 pendant l'entrée
    q = f'clip((t-{end - dur:.3f})/{dur:.3f},0,1)'      # 0 -> 1 pendant la sortie

    chain = ['format=rgba']
    if a_in != 'none':
        chain.append(f"fade=t=in:st={start:.3f}:d={dur * (0.5 if a_in == 'pop' else 1):.3f}:alpha=1")
    if a_out != 'none':
        chain.append(f'fade=t=out:st={end - dur:.3f}:d={dur:.3f}:alpha=1')
    factors = []
    if a_in == 'zoom':
        factors.append(f'(0.6+0.4*(1-pow(1-{p},3)))')
    elif a_in == 'pop':  # « back out » : dépasse un peu puis se pose
        factors.append(f'max(0.05,1+2.70158*pow({p}-1,3)+1.70158*pow({p}-1,2))')
    if a_out == 'zoom':
        factors.append(f'(1-0.4*pow({q},2))')
    if factors:
        s = '*'.join(factors)
        chain.append(f"scale=w='max(2,trunc(iw*{s}/2)*2)':h='max(2,trunc(ih*{s}/2)*2)':eval=frame")

    shift_v, shift_h = 0.08 * out_h, 0.25 * out_w
    ease_in, ease_out = f'pow(1-{p},3)', f'pow({q},3)'
    dx, dy = '', ''
    dy += {'slide_up': f'+{shift_v:.0f}*{ease_in}', 'slide_down': f'-{shift_v:.0f}*{ease_in}'}.get(a_in, '')
    dx += {'slide_left': f'+{shift_h:.0f}*{ease_in}', 'slide_right': f'-{shift_h:.0f}*{ease_in}'}.get(a_in, '')
    dy += {'slide_up': f'-{shift_v:.0f}*{ease_out}', 'slide_down': f'+{shift_v:.0f}*{ease_out}'}.get(a_out, '')
    dx += {'slide_left': f'-{shift_h:.0f}*{ease_out}', 'slide_right': f'+{shift_h:.0f}*{ease_out}'}.get(a_out, '')

    src, label = nxt('tx'), nxt()
    enable = _enable_expr({'start': start, 'end': None if end >= total - 1e-3 else end}, total)
    return [
        f"[{info['input']}:v]{','.join(chain)}{src}",
        f"{current}{src}overlay=x='{info['cx']:.0f}-w/2{dx}':y='{info['cy']:.0f}-h/2{dy}':eof_action=repeat{enable}{label}",
    ], label


def build_filter_complex(
    background_mode: str,
    speed: float,
    music: bool,
    music_volume: float,
    edit_settings: dict | None = None,
    allow_text_align: bool = True,
    has_audio: bool = True,
    image_inputs: list[dict] | None = None,
    duration: float | None = None,
    output_size: tuple[int, int] | None = None,
    text_images: dict[str, dict] | None = None,
    voice_input: int = 0,
) -> str:
    """Graphe ffmpeg complet. Entrées : 0 = vidéo, 1 = musique (si music), puis images (image_inputs[i]['input']).

    ``text_images`` : {'title' | 'text_<i>': entrée de prepare_text_images() + 'input' (n° d'entrée)}
    pour les textes rendus en PNG (emojis, styles, animations), à la place de drawtext.
    ``voice_input`` : entrée qui porte le son du clip (0 = la vidéo elle-même).
    """
    edit_settings = edit_settings or {}
    mode = edit_settings.get('fit') or background_mode or BACKGROUND_MODE
    if mode not in FIT_MODES:
        mode = 'blur'
    out_w, out_h = output_size or (TARGET_WIDTH, TARGET_HEIGHT)
    music_volume = max(0.0, min(music_volume, 1.0))
    total = max(0.1, float(duration or 0) or 60.0)  # durée du clip rendu (après vitesse)

    title_enabled = bool(edit_settings.get('title_enabled', False))
    title_text = str(edit_settings.get('title_text') or '').strip()
    title_position_y = int(edit_settings.get('title_position_y', 50))
    title_font_size = max(16, min(160, int(edit_settings.get('title_font_size') or 52)))
    title_color = _drawtext_color(edit_settings.get('title_color'), '#FFFFFF')
    title_box_color = _drawtext_color(edit_settings.get('title_bg_color'), '#000000cc')
    caption_text = strip_emoji(str(edit_settings.get('caption_text') or ''))  # drawtext : pas d'emojis
    captions_file = edit_settings.get('captions_file')
    fontfile, bold_fontfile = _fonts(edit_settings)
    text_images = text_images or {}
    # Deux niveaux d'échappement ffmpeg : guillemets + « \: ». Sans cela, le « : »
    # de « C:\ » coupait l'option et tout titre incrusté échouait sous Windows.
    fontfile_arg = _escape_filter_path(fontfile)

    def escape_drawtext(value: str) -> str:
        return (
            (value or '')
            .replace('\\', '\\\\')
            .replace(':', '\\:')
            .replace("'", r"\'")
            .replace('%', '\\%')
            .replace('\n', ' ')
        )

    steps: list[str] = []

    speed = max(0.5, min(float(speed), 2.0))
    retime = abs(speed - 1.0) > 1e-3
    # setpts avant fps : on ne filtre pas des images qui seront jetées.
    head = f"[0:v]{_video_speed_chain(speed) + ',' if retime else ''}fps={TARGET_FPS}"
    mirror = ''
    if bool(edit_settings.get('mirror_enabled')):
        vertical = str(edit_settings.get('mirror_direction') or 'horizontal').lower() == 'vertical'
        mirror = 'vflip,' if vertical else 'hflip,'

    if mode == 'crop':
        steps.append(f"{head},scale={out_w}:{out_h}:force_original_aspect_ratio=increase,crop={out_w}:{out_h},{mirror}setsar=1[vbase]")
    elif mode == 'original':
        steps.append(f"{head},scale={out_w}:{out_h},{mirror}setsar=1[vbase]")
    else:
        fg_chain = f"scale={out_w}:{out_h}:force_original_aspect_ratio=decrease,{mirror}setsar=1[v0]"
        if mode == 'bars':
            steps.append(f"{head},{fg_chain}")
            steps.append(f"[v0]pad={out_w}:{out_h}:(ow-iw)/2:(oh-ih)/2:black[vbase]")
        else:
            # Fond flou : calculé en 1/4 de résolution puis agrandi (visuellement
            # équivalent à gblur=sigma=28 en pleine résolution, pour une fraction du coût).
            bw, bh = _even(out_w / BLUR_DOWNSCALE), _even(out_h / BLUR_DOWNSCALE)
            steps.append(f"{head},split=2[fgsrc][bgsrc]")
            steps.append(f"[fgsrc]{fg_chain}")
            steps.append(
                f"[bgsrc]scale={bw}:{bh}:force_original_aspect_ratio=increase:flags=fast_bilinear,"
                f"crop={bw}:{bh},gblur=sigma={BLUR_SIGMA / BLUR_DOWNSCALE:.2f},"
                f"scale={out_w}:{out_h}:flags=bilinear,setsar=1[bg]"
            )
            steps.append("[bg][v0]overlay=(W-w)/2:(H-h)/2[vbase]")

    current = '[vbase]'
    counter = 0

    def nxt(prefix='v'):
        nonlocal counter
        counter += 1
        return f'[{prefix}{counter}]'

    # Zoom lent (effet « Ken Burns ») sur toute la durée.
    zoom = edit_settings.get('zoom') or {}
    if zoom.get('enabled'):
        amount = _num(zoom.get('amount'), 0.08, 0.01, 0.4)
        label = nxt()
        steps.append(
            f"{current}scale=w='trunc(iw*(1+{amount:.4f}*t/{total:.3f})/2)*2':"
            f"h='trunc(ih*(1+{amount:.4f}*t/{total:.3f})/2)*2':eval=frame,crop={out_w}:{out_h}{label}"
        )
        current = label

    # Images et emojis (sous les sous-titres pour qu'ils restent lisibles).
    for item in image_inputs or []:
        width_px = _even(_num(item.get('w'), 0.25, 0.02, 1.5) * out_w)
        opacity = _num(item.get('opacity'), 1, 0, 1)
        cx = _num(item.get('x'), 0.5, -0.5, 1.5) * out_w
        cy = _num(item.get('y'), 0.5, -0.5, 1.5) * out_h
        src_label, label = nxt('ov'), nxt()
        alpha = f",colorchannelmixer=aa={opacity:.3f}" if opacity < 0.999 else ''
        steps.append(f"[{int(item['input'])}:v]scale={width_px}:-1,format=rgba{alpha}{src_label}")
        steps.append(
            f"{current}{src_label}overlay=x={cx:.0f}-w/2:y={cy:.0f}-h/2:eof_action=repeat{_enable_expr(item, total)}{label}"
        )
        current = label

    if captions_file:
        subtitle_path = _escape_filter_path(captions_file)
        caption_style = str(edit_settings.get('captions_style') or 'bold_bottom').lower()
        font_size = int(edit_settings.get('captions_font_size') or 48)
        if caption_style == 'minimal_top':
            font_size = max(28, font_size - 8)
        elif caption_style == 'karaoke':
            font_size = max(40, font_size)
        force_style = (
            f"FontName=Arial,"
            f"FontSize={font_size},"
            f"PrimaryColour={_ass_color(str(edit_settings.get('captions_color') or '#FFFFFF'))},"
            f"BackColour={_ass_color(str(edit_settings.get('captions_bg_color') or '#000000'))},"
            # BorderStyle=3 : boîte opaque dont la couleur est OutlineColour pour libass.
            f"OutlineColour={_ass_color(str(edit_settings.get('captions_bg_color') or '#000000'))},"
            f"BorderStyle=3,Outline=8,Shadow=0"
            # Alignment et MarginV restent ceux du fichier ASS (cf. vertical_editor historique).
        )
        label = nxt()
        steps.append(f"{current}subtitles=filename='{subtitle_path}':force_style='{force_style}'{label}")
        current = label
    elif caption_text:
        label = nxt()
        steps.append(
            f"{current}drawtext=fontfile='{fontfile_arg}':text='{escape_drawtext(caption_text)}':"
            f"fontcolor=white:fontsize=42:box=1:boxcolor=black@0.6:boxborderw=14:"
            f"x=(w-text_w)/2:y=h-(text_h*2.3){label}"
        )
        current = label

    t_style = title_style(edit_settings)
    if t_style['uppercase']:
        title_text = title_text.upper()
    if title_enabled and title_text and 'title' in text_images:
        # Titre en PNG (emojis, police, contour, ombre, animation…), boîte au même endroit que drawtext.
        new_steps, current = _text_image_steps(current, text_images['title'], total, out_w, out_h, nxt)
        steps += new_steps
    elif title_enabled and title_text:
        title_lines = wrap_title(title_text, title_font_size, out_w)
        title_raw = edit_settings.get('title_style') or {}
        title_enable = _enable_expr({'start': title_raw.get('start'), 'end': title_raw.get('end')}, total)
        multiline = ''
        if len(title_lines) > 1:
            multiline = f":line_spacing={int(title_font_size * 0.2)}"
            if allow_text_align:
                multiline += ':text_align=C'  # ffmpeg >= 6.1 : lignes centrées
        title_file = _text_file('\n'.join(title_lines))
        label = nxt()
        steps.append(
            f"{current}drawtext=fontfile='{fontfile_arg}':textfile='{_escape_filter_path(title_file)}':expansion=none:"
            f"fontcolor={title_color}:fontsize={title_font_size}:box=1:boxcolor={title_box_color}:boxborderw=18{multiline}:"
            f"x=(w-text_w)/2:y={max(16, title_position_y)}{title_enable}{label}"
        )
        current = label

    # Textes libres (accroche, appel à l'action…), positionnés et limités dans le temps.
    for index, item in enumerate(edit_settings.get('text_overlays') or []):
        if f'text_{index}' in text_images:
            new_steps, current = _text_image_steps(current, text_images[f'text_{index}'], total, out_w, out_h, nxt)
            steps += new_steps
            continue
        text = strip_emoji(str(item.get('text') or ''))
        if item.get('uppercase'):
            text = text.upper()
        if not text:
            continue
        size = int(_num(item.get('font_size'), 64, 16, 220))
        font = _escape_filter_path(bold_fontfile if item.get('bold', True) else fontfile)
        bg = str(item.get('bg_color') or '#00000000')
        box = ''
        if _overlay_has_box(item):
            box = f":box=1:boxcolor={_drawtext_color(bg, '#000000b3')}:boxborderw={max(8, size // 4)}"
        border = ':borderw=3:bordercolor=black@0.85' if not box else ''
        cx = _num(item.get('x'), 0.5, -0.5, 1.5) * out_w
        cy = _num(item.get('y'), 0.3, -0.5, 1.5) * out_h
        align = ':text_align=C' if allow_text_align and '\n' in text else ''
        label = nxt()
        steps.append(
            f"{current}drawtext=fontfile='{font}':textfile='{_escape_filter_path(_text_file(text))}':expansion=none:"
            f"fontcolor={_drawtext_color(item.get('color'), '#FFFFFF')}:fontsize={size}{box}{border}{align}:"
            f"line_spacing={int(size * 0.15)}:x={cx:.0f}-text_w/2:y={cy:.0f}-text_h/2{_enable_expr(item, total)}{label}"
        )
        current = label

    # Barre de progression : se remplit de 0 à 100 % sur la durée du clip.
    # position : bottom | top | border (fait le tour du cadre, sens horaire depuis le coin haut-gauche).
    bar = edit_settings.get('progress_bar') or {}
    if bar.get('enabled'):
        height = int(_num(bar.get('height'), 12, 4, 60))
        position = str(bar.get('position') or 'bottom')
        color = _drawtext_color(bar.get('color'), '#FACC15').split('@')[0]
        if position == 'border':
            perimeter = 2 * out_w + 2 * out_h
            done = f"{perimeter}*t/{total:.3f}"  # longueur parcourue (px)
            segments = [
                # (taille, x, y) : haut -> droite -> bas (droite à gauche) -> gauche (bas vers haut)
                (f"{out_w}x{height}", f"-w+min(w,max(0,{done}))", "0"),
                (f"{height}x{out_h}", f"{out_w - height}", f"-h+min(h,max(0,{done}-{out_w}))"),
                (f"{out_w}x{height}", f"{out_w}-min(w,max(0,{done}-{out_w + out_h}))", f"{out_h - height}"),
                (f"{height}x{out_h}", "0", f"{out_h}-min(h,max(0,{done}-{2 * out_w + out_h}))"),
            ]
        else:
            y = 0 if position == 'top' else out_h - height
            segments = [(f"{out_w}x{height}", f"-w+w*t/{total:.3f}", str(y))]
        for size, x_expr, y_expr in segments:
            src_label, label = nxt('pb'), nxt()
            steps.append(f"color=c={color}:s={size}:r={TARGET_FPS}{src_label}")
            steps.append(f"{current}{src_label}overlay=x='{x_expr}':y='{y_expr}':shortest=1{label}")
            current = label

    fade = bool((edit_settings.get('fade') or {}).get('enabled'))
    video_tail = 'format=yuv420p'
    if fade:
        out_d = min(0.5, total / 4)
        video_tail = f"fade=t=in:st=0:d={min(0.35, total / 4):.3f},fade=t=out:st={max(0, total - out_d):.3f}:d={out_d:.3f},format=yuv420p"
    steps.append(f"{current}{video_tail}[vout]")

    # ---------------------------------------------------------------- audio
    voice_volume = _num(edit_settings.get('voice_volume'), 1, 0, 3)
    if has_audio:
        steps.append(f"[{voice_input}:a]{_atempo_chain(speed) if retime else 'anull'},volume={voice_volume:.3f}[a0]")
    else:
        steps.append(f"anullsrc=r=48000:cl=stereo,atrim=duration={total:.3f}[a0]")
    if music:
        fade_in = _num(edit_settings.get('music_fade_in'), 0.5, 0, 10)
        fade_out = _num(edit_settings.get('music_fade_out'), 1.0, 0, 10)
        music_chain = f"[1:a]volume={music_volume:.3f}"
        if fade_in > 0:
            music_chain += f",afade=t=in:st=0:d={fade_in:.2f}"
        if fade_out > 0:
            music_chain += f",afade=t=out:st={max(0.0, total - fade_out):.3f}:d={fade_out:.2f}"
        steps.append(f"{music_chain}[a1]")
        if edit_settings.get('music_ducking') and has_audio and voice_volume > 0:
            # La musique baisse automatiquement quand quelqu'un parle.
            steps.append("[a0]asplit=2[a0m][a0sc]")
            steps.append("[a1][a0sc]sidechaincompress=threshold=0.02:ratio=10:attack=15:release=350[a1d]")
            steps.append("[a0m][a1d]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[amix]")
        else:
            steps.append("[a0][a1]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[amix]")
        mixed = '[amix]'
    else:
        mixed = '[a0]'
    audio_tail = []
    if fade:
        audio_tail.append(f"afade=t=in:st=0:d=0.25,afade=t=out:st={max(0, total - 0.5):.3f}:d=0.5")
    if edit_settings.get('loudnorm'):
        # Niveau des plateformes (TikTok/Reels/Shorts ~ -14 LUFS), sans saturation.
        audio_tail.append('loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000')
    else:
        audio_tail.append('alimiter=limit=0.95')
    steps.append(f"{mixed}{','.join(audio_tail)}[aout]")

    return ";".join(steps)


def probe_media(path: str | Path, ffmpeg_binary: str = 'ffmpeg') -> dict:
    """Largeur, hauteur, durée et présence d'audio (ffprobe)."""
    ffprobe = 'ffprobe'
    if ffmpeg_binary and Path(ffmpeg_binary).name.lower().startswith('ffmpeg'):
        candidate = Path(ffmpeg_binary).with_name(Path(ffmpeg_binary).name.lower().replace('ffmpeg', 'ffprobe'))
        if candidate.exists():
            ffprobe = str(candidate)
    if ffprobe == 'ffprobe' and not shutil.which('ffprobe'):
        return {}
    try:
        out = subprocess.run(
            [ffprobe, '-v', 'error', '-show_entries', 'stream=codec_type,width,height:stream_side_data=rotation:format=duration',
             '-of', 'json', str(path)],
            capture_output=True, text=True, timeout=60,
        )
        data = json.loads(out.stdout or '{}')
    except Exception:
        return {}
    info = {'has_audio': False}
    for stream in data.get('streams', []):
        if stream.get('codec_type') == 'video' and 'width' not in info:
            width, height = stream.get('width'), stream.get('height')
            rotation = 0
            for side in stream.get('side_data_list') or []:
                rotation = int(side.get('rotation') or 0)
            if abs(rotation) in (90, 270):
                width, height = height, width
            info.update(width=width, height=height)
        if stream.get('codec_type') == 'audio':
            info['has_audio'] = True
    try:
        info['duration'] = float((data.get('format') or {}).get('duration'))
    except (TypeError, ValueError):
        pass
    return info


def output_dimensions(edit_settings: dict | None, source_info: dict | None) -> tuple[int, int]:
    """Taille de sortie : préréglage choisi, ou taille de la source (max 1920 px) en mode « original »."""
    edit_settings = edit_settings or {}
    if (edit_settings.get('fit') == 'original') and source_info and source_info.get('width'):
        width, height = float(source_info['width']), float(source_info['height'])
        ratio = min(1.0, 1920 / max(width, height))
        return _even(width * ratio), _even(height * ratio)
    width = int(_num(edit_settings.get('output_width'), TARGET_WIDTH, 240, 3840))
    height = int(_num(edit_settings.get('output_height'), TARGET_HEIGHT, 240, 3840))
    return _even(width), _even(height)


def render_vertical_clip(
    input_video: str | Path,
    output_video: str | Path,
    background_mode: str = BACKGROUND_MODE,
    speed: float = DEFAULT_SPEED,
    music_path: str | Path | None = None,
    music_volume: float = DEFAULT_MUSIC_VOLUME,
    edit_settings: dict | None = None,
    start: float | None = None,
    duration: float | None = None,
    ffmpeg_binary: str = "ffmpeg",
    preset: str | None = None,
    runner=None,
) -> Path:
    """Rend un clip habillé.

    Si ``start``/``duration`` sont fournis, l'extrait est lu directement dans
    ``input_video`` (seek rapide avant ``-i``) : découpe et rendu en une seule passe.
    ``edit_settings['image_overlays']`` : [{path, x, y, w, opacity, start, end}] (PNG/JPG).
    ``runner`` : remplace ``subprocess.run`` pour lancer ffmpeg (ex. rendu interruptible).
    """
    input_video = Path(input_video)
    output_video = Path(output_video)
    output_video.parent.mkdir(parents=True, exist_ok=True)
    edit_settings = dict(edit_settings or {})

    if not input_video.exists():
        raise FileNotFoundError(f"Video source introuvable: {input_video}")

    music_enabled = bool(music_path)
    music_file = Path(music_path) if music_enabled else None
    if music_enabled and not music_file.exists():
        raise FileNotFoundError(f"Musique introuvable: {music_file}")
    music_start = _num(edit_settings.get('music_start'), 0, 0)

    source_info = probe_media(input_video, ffmpeg_binary)
    has_audio = source_info.get('has_audio', True) if source_info else True
    speed = max(0.5, min(float(speed), 2.0))
    raw_duration = float(duration) if duration is not None else source_info.get('duration')
    if raw_duration is None and start is None:
        raw_duration = 60.0
    elif raw_duration is not None and duration is None and start:
        raw_duration = max(0.1, raw_duration - float(start))
    total = max(0.1, float(raw_duration or 60.0) / speed)
    out_size = output_dimensions(edit_settings, source_info)

    images = []
    for item in edit_settings.get('image_overlays') or []:
        path = Path(str(item.get('path') or ''))
        if path.is_file():
            images.append({**item, 'path': str(path)})
    first_image_input = 2 if music_enabled else 1
    for offset, item in enumerate(images):
        item['input'] = first_image_input + offset

    # Textes en PNG (emojis, styles, animations) : entrées ajoutées après les images.
    text_pngs = prepare_text_images(edit_settings, out_size)
    text_images = {}
    for offset, item in enumerate(text_pngs):
        item['input'] = first_image_input + len(images) + offset
        text_images[item['key']] = item

    # Voix sans musique : remplace le son de la vidéo (dernière entrée).
    voice_track = edit_settings.get('voice_track') if has_audio else None
    voice_input = first_image_input + len(images) + len(text_pngs) if voice_track else 0

    quality = str(edit_settings.get('quality') or 'standard')
    crf = QUALITY_CRF.get(quality, CRF)

    def _build_cmd(allow_text_align: bool) -> list[str]:
        filter_complex = build_filter_complex(
            background_mode=background_mode,
            speed=speed,
            music=music_enabled,
            music_volume=music_volume,
            edit_settings=edit_settings,
            allow_text_align=allow_text_align,
            has_audio=has_audio,
            image_inputs=images,
            duration=total,
            output_size=out_size,
            text_images=text_images,
            voice_input=voice_input,
        )
        return _ffmpeg_command(filter_complex)

    def _ffmpeg_command(filter_complex: str) -> list[str]:
        cmd = [ffmpeg_binary, "-hide_banner", "-loglevel", "error", "-y"]
        if start is not None:
            cmd += ["-ss", f"{max(0.0, float(start)):.3f}"]
        if duration is not None:
            cmd += ["-t", f"{float(duration):.3f}"]
        cmd += ["-i", str(input_video)]
        if music_enabled:
            if music_start > 0:
                cmd += ["-ss", f"{music_start:.3f}"]
            cmd += ["-stream_loop", "-1", "-i", str(music_file)]
        for item in images + text_pngs:
            cmd += ["-loop", "1", "-framerate", str(TARGET_FPS), "-i", item['path']]
        if voice_track:
            cmd += ["-i", str(voice_track)]
        cmd += [
            "-filter_complex",
            filter_complex,
            "-map",
            "[vout]",
            "-map",
            "[aout]",
            "-t",
            f"{total:.3f}",
            "-c:v",
            VIDEO_CODEC,
            "-preset",
            preset or PRESET,
            "-crf",
            str(crf),
            "-c:a",
            AUDIO_CODEC,
            "-b:a",
            "192k",
            "-movflags",
            "+faststart",
            str(output_video),
        ]
        return cmd

    def _run(cmd):
        (runner or subprocess.run)(cmd, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                   text=True, encoding="utf-8", errors="replace")

    try:
        try:
            _run(_build_cmd(allow_text_align=True))
        except subprocess.CalledProcessError as exc:
            # ffmpeg < 6.1 ne connaît pas text_align : on relance sans centrer les lignes.
            if 'text_align' not in (exc.stderr or ''):
                raise
            _run(_build_cmd(allow_text_align=False))
    except subprocess.CalledProcessError as exc:
        # Ne pas laisser de fichier partiel, et remonter la vraie erreur ffmpeg.
        output_video.unlink(missing_ok=True)
        raise RuntimeError(f"ffmpeg a échoué ({exc.returncode}) : {(exc.stderr or '')[-800:]}") from exc
    return output_video
