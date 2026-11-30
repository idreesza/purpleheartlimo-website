#!/usr/bin/env python3
"""URL rules for the static site (no server).

Used at build time by scripts/gen_vercel.py and scripts/build_vercel.py and
by the tests:

* legacy redirects (301) and retired URLs (410) from netlify.toml, which is
  kept only as the redirect source list — Vercel serves vercel.json;
* each page's own <link rel="canonical"> to collapse duplicate URL forms.
"""
import os
import posixpath
import re
import tomllib
import urllib.parse

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def _load_redirects():
    """Load path-based redirect rules from netlify.toml (single source of
    truth for legacy-slug 301s). Host-based rules (www) are handled in code;
    status-200 rewrites are covered by the extensionless handler or native
    /api endpoints; the /* -> /404.html catch-all is handled as a custom
    error page."""
    exact, prefixes = {}, []
    try:
        with open(os.path.join(ROOT, 'netlify.toml'), 'rb') as f:
            rules = tomllib.load(f).get('redirects', [])
    except Exception as e:
        print('WARNING: could not load netlify.toml redirects:', e)
        return exact, prefixes
    for r in rules:
        frm, to, status = r.get('from', ''), r.get('to', ''), int(r.get('status', 301))
        if frm.startswith('http') or status not in (301, 410) or frm == '/*':
            continue
        # Query-gated rules must not become unconditional path redirects.
        # The retired blog pagination parameters are handled explicitly below.
        if r.get('query'):
            continue
        if frm.endswith('/*'):
            prefixes.append((frm[:-1], to, status))  # keep trailing slash on prefix
        else:
            exact.setdefault(frm, (to, status))
    return exact, prefixes

REDIRECTS_EXACT, REDIRECT_PREFIXES = _load_redirects()


def _redirect_destination(request_target):
    """Resolve configured aliases without emitting intermediate redirects.

    Only explicit legacy mappings are followed; unknown blog slugs are never
    guessed into folder URLs. Query parameters are preserved.
    """
    parsed = urllib.parse.urlsplit(request_target)
    path, query = parsed.path, parsed.query

    seen = set()
    while path not in seen:
        seen.add(path)
        hit = REDIRECTS_EXACT.get(path)
        if hit is None and path != '/':
            hit = REDIRECTS_EXACT.get(path.rstrip('/'))
        if hit is None:
            for prefix, to, status in REDIRECT_PREFIXES:
                if path.startswith(prefix):
                    hit = (to, status)
                    break
        if hit is None:
            break
        to, status = hit
        if status == 410:
            return to, status
        if to == path:
            break
        if to in seen:
            # Bad future configuration must not create a browser redirect loop.
            return None
        path = to

    destination = path + ('?' + query if query else '')
    return (destination, 301) if destination != request_target else None


_CANONICAL_RE = re.compile(
    r'<link\b[^>]*\brel\s*=\s*["\']canonical["\'][^>]*>', re.I)
_HREF_RE = re.compile(r'\bhref\s*=\s*["\']([^"\']+)["\']', re.I)
_canonical_cache = {}


def _page_file_for(root, url_path):
    """Map a request path to the HTML file the static handler would serve
    (including the alias forms that duplicate a canonical URL), or None."""
    try:
        rel = posixpath.normpath('/' + urllib.parse.unquote(url_path).lstrip('/'))
    except (TypeError, ValueError):
        return None
    if rel.startswith('/..'):
        return None
    base = os.path.join(root, rel.lstrip('/'))
    candidates = []
    if url_path.endswith('/'):
        candidates = [os.path.join(base, 'index.html'), base.rstrip('/\\') + '.html']
    elif url_path.endswith('.html'):
        candidates = [base]
    elif not os.path.splitext(rel)[1]:
        candidates = [base + '.html', os.path.join(base, 'index.html')]
    for candidate in candidates:
        if os.path.isfile(candidate):
            return os.path.realpath(candidate)
    return None


def _canonical_path(html_file):
    """Path component of the page's own <link rel="canonical">, cached by mtime."""
    try:
        mtime = os.path.getmtime(html_file)
    except OSError:
        return None
    cached = _canonical_cache.get(html_file)
    if cached and cached[0] == mtime:
        return cached[1]
    path = None
    try:
        with open(html_file, encoding='utf-8', errors='replace') as f:
            head = f.read(65536)
        tag = _CANONICAL_RE.search(head)
        href = _HREF_RE.search(tag.group(0)) if tag else None
        if href:
            parsed = urllib.parse.urlsplit(href.group(1))
            if parsed.netloc in ('', 'purpleheartlimo.com') and parsed.path.startswith('/'):
                path = parsed.path
    except OSError:
        path = None
    _canonical_cache[html_file] = (mtime, path)
    return path


def _canonical_redirect_target(root, request_target):
    """Return the canonical URL when ``request_target`` is a duplicate address
    of the same page (/x/index.html, /post vs /post.html, /post/ vs /post),
    else None. Only redirects when the canonical resolves to the very same
    file, so pages that canonicalise elsewhere are never redirected here."""
    parsed = urllib.parse.urlsplit(request_target)
    path = parsed.path
    if not path or path.startswith('/api/'):
        return None
    html_file = _page_file_for(root, path)
    if not html_file:
        return None
    canonical = _canonical_path(html_file)
    if not canonical or canonical == path:
        return None
    if _page_file_for(root, canonical) != html_file:
        return None
    return canonical + ('?' + parsed.query if parsed.query else '')


def is_private_path(path):
    """Repository files that must never be published as part of the site."""
    try:
        decoded = urllib.parse.unquote(path)
        normalized = posixpath.normpath('/' + decoded.lstrip('/'))
    except (TypeError, ValueError):
        return True
    lower = normalized.lower()
    if (
        lower.endswith(('.py', '.pyc', '.pyo', '.ts', '.md', '.toml'))
        or lower in ('/.replit', '/.htaccess')
        or lower.startswith(('/.git/', '/scripts/', '/compiled-static/',
                             '/node_modules/', '/generated-artifacts/', '/api/'))
        or lower in ('/.git', '/scripts', '/api')
    ):
        return True
    if lower.startswith('/attached_assets/'):
        extension = os.path.splitext(lower)[1]
        if extension in ('.txt', '.md', '.json', '.toml', '.yaml', '.yml', '.csv',
                         '.py', '.js', '.ts', '.css', '.html'):
            return True
    return False


def retired_paths():
    """URL paths answered 410 Gone by the old server (now a real 404)."""
    return sorted(src for src, (_, status) in REDIRECTS_EXACT.items() if status == 410)
