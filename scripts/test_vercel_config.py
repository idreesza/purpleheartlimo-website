#!/usr/bin/env python3
"""vercel.json must be current, redirect in one hop, rewrite to real files,
use path-to-regexp sources only, and route nothing to a server."""
from pathlib import Path
import json
import re
import sys
import unittest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "scripts"))
import gen_vercel  # noqa: E402



class VercelConfigTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.config = gen_vercel.build_config()

    def test_committed_config_is_current(self):
        committed = json.loads((ROOT / "vercel.json").read_text(encoding="utf-8"))
        self.assertEqual(committed, json.loads(json.dumps(self.config)))

    def test_redirects_are_single_hop_301s(self):
        sources = {r["source"] for r in self.config["redirects"]}
        for rule in self.config["redirects"]:
            self.assertEqual(rule["statusCode"], 301)
            self.assertNotIn(rule["destination"], sources, rule)

    def test_static_rewrites_point_at_existing_files(self):
        for rule in self.config["rewrites"]:
            dest = rule["destination"]
            self.assertTrue((ROOT / dest.lstrip("/")).is_file(), rule)

    def test_sitemap_urls_are_not_redirected(self):
        xml = (ROOT / "sitemap.xml").read_text(encoding="utf-8")
        sources = {r["source"] for r in self.config["redirects"]}
        for url in xml.split("<loc>")[1:]:
            path = url.split("</loc>")[0].replace("https://purpleheartlimo.com", "")
            self.assertNotIn(path, sources)

    def test_sources_use_path_to_regexp_without_raw_regex_groups(self):
        rules = self.config["redirects"] + self.config["rewrites"] + self.config["headers"]
        for rule in rules:
            self.assertNotRegex(rule["source"], r"[()\\]|\.\*", rule)
        self.assertEqual({h["source"] for h in self.config["headers"]}, {"/:path*"})

    def test_static_only_except_the_send_function(self):
        self.assertEqual(set(self.config["functions"]), {"api/send.ts"})
        self.assertEqual(sorted(p.name for p in (ROOT / "api").iterdir()), ["send.ts"])
        for rule in self.config["rewrites"]:
            self.assertFalse(rule["destination"].startswith("/api/"), rule)
        for gone in ("server.py", "api/index.py", "netlify/functions"):
            self.assertFalse((ROOT / gone).exists(), gone)


if __name__ == "__main__":
    unittest.main()
