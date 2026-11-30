#!/usr/bin/env python3
"""Vercel build: produce dist/ = public site files + minified, cache-versioned
pages from compiled-static/. The output is plain static files.

Run by Vercel as the buildCommand (see vercel.json). Private files (Python,
config, scripts, briefs) and retired (formerly 410) pages are left out, so
those URLs answer a real 404. GOOGLE_MAPS_BROWSER_API_KEY, if set, is written
to /maps-browser-key.json for the browser-side address autocomplete.
"""
from pathlib import Path
import json
import os
import shutil
import sys

ROOT = Path(__file__).resolve().parent.parent
DIST = ROOT / 'dist'
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / 'scripts'))

import build_static_assets  # noqa: E402
from site_routes import is_private_path, retired_paths  # noqa: E402

# Repo-only files that are not part of the public site.
SKIP_TOP = {'api', 'dist', 'exports', 'reports', 'screenshots', 'compiled-static',
            'generated-artifacts', 'netlify', 'scripts', 'node_modules'}
SKIP_FILES = {'vercel.json', 'package.json', 'package-lock.json', 'Dockerfile',
              'render.yaml', 'netlify.toml', 'tsconfig.json', '.htaccess'}


def _retired_files():
    files = set()
    for url in retired_paths():
        stem = url.strip('/')
        if stem:
            files.update({stem, stem + '.html', stem + '/index.html'})
    return files


RETIRED_FILES = _retired_files()


def is_public(rel):
    parts = rel.split('/')
    if parts[0] in SKIP_TOP or rel in SKIP_FILES or rel.startswith('images/_orig/'):
        return False
    if rel.endswith('.md') or rel in RETIRED_FILES:
        return False
    return not is_private_path('/' + rel)


def main():
    build_static_assets.build()
    shutil.rmtree(DIST, ignore_errors=True)
    copied = 0
    for path in build_static_assets.public_files():
        rel = path.relative_to(ROOT).as_posix()
        if not is_public(rel):
            continue
        compiled = ROOT / 'compiled-static' / rel
        source = compiled if compiled.is_file() else path
        target = DIST / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source, target)
        copied += 1
    DIST.mkdir(parents=True, exist_ok=True)
    key = os.environ.get('GOOGLE_MAPS_BROWSER_API_KEY', '').strip()
    (DIST / 'maps-browser-key.json').write_text(json.dumps({'key': key}) + '\n', encoding='utf-8')
    if not key:
        print('note: GOOGLE_MAPS_BROWSER_API_KEY not set; address autocomplete will show manual entry')
    print(f'dist/: {copied} public files')


if __name__ == '__main__':
    main()
