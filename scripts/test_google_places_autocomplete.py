#!/usr/bin/env python3
"""Focused checks for the Places API (New) address integration."""
import json
import os
import tempfile
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "scripts"))
import build_vercel  # noqa: E402


class GooglePlacesIntegrationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.helper = (ROOT / "js/google-places-autocomplete.js").read_text()

    def test_helper_uses_places_new_sessions_and_coordinates(self):
        self.assertIn("places.AutocompleteSuggestion", self.helper)
        self.assertIn("fetchAutocompleteSuggestions(", self.helper)
        self.assertIn("new places.AutocompleteSessionToken()", self.helper)
        self.assertIn("place.fetchFields({ fields: ['formattedAddress', 'location', 'displayName'] })", self.helper)
        self.assertIn("Powered by Google", self.helper)
        self.assertIn("powered_by_google_on_white.png", self.helper)
        self.assertIn("https://maps.googleapis.com/maps/api/js?", self.helper)
        self.assertIn("key=' + encodeURIComponent(browserKey)", self.helper)
        self.assertIn("&v=weekly&loading=async&libraries=", self.helper)
        self.assertEqual(self.helper.count("https://maps.googleapis.com/maps/api/js?"), 1)
        self.assertIn("Google Maps authentication failed", self.helper)
        self.assertIn("Google Maps library unavailable", self.helper)
        self.assertIn("suppressNextInput", self.helper)
        self.assertNotIn("google.maps.places.Autocomplete", self.helper)
        self.assertNotIn("nominatim.openstreetmap.org", self.helper)

    def test_selected_coordinates_are_forwarded_to_route_calculators(self):
        pricing = (ROOT / "js/pricing.js").read_text()
        routing = (ROOT / "js/routing.js").read_text()
        self.assertIn("routing.selectedPoint(origin)", pricing)
        self.assertIn("field.dataset.lat", routing)
        self.assertIn("router.project-osrm.org", routing)

    def test_no_competing_maps_javascript_loader_in_pages(self):
        excluded = {'node_modules', 'compiled-static', 'dist', 'generated-artifacts', '.local', '.git'}
        page_files = [p for p in ROOT.rglob("*.html") if not excluded.intersection(p.relative_to(ROOT).parts)]
        for page in page_files:
            text = page.read_text()
            self.assertNotIn("maps.googleapis.com/maps/api/js", text, page.name)
            self.assertNotIn("maps.google.com/maps/api/js", text, page.name)
            self.assertNotIn("google.maps.places.Autocomplete", text, page.name)
        for script in ROOT.rglob("*.js"):
            if excluded.intersection(script.relative_to(ROOT).parts):
                continue
            if script == ROOT / "js/google-places-autocomplete.js":
                continue
            text = script.read_text()
            self.assertNotIn("/maps/api/js", text, script.name)

    def test_pages_use_one_shared_helper(self):
        for relative in ("index.html", "booking.html", "es/booking.html"):
            text = (ROOT / relative).read_text()
            self.assertIn("/js/google-places-autocomplete.js", text)
            self.assertNotIn("nominatim.openstreetmap.org", text)
            self.assertNotIn("initNominatimAutocomplete", text)

    def test_browser_key_is_a_build_time_static_file(self):
        self.assertIn("var KEY_ENDPOINT = '/maps-browser-key.json';", self.helper)
        with tempfile.TemporaryDirectory() as tmp, \
                patch.object(build_vercel, "DIST", Path(tmp)), \
                patch.object(build_vercel.build_static_assets, "build"), \
                patch.object(build_vercel.build_static_assets, "public_files", return_value=[]), \
                patch.dict(os.environ, {"GOOGLE_MAPS_BROWSER_API_KEY": "test-restricted-browser-key"}):
            build_vercel.main()
            written = json.loads((Path(tmp) / "maps-browser-key.json").read_text())
        self.assertEqual(written, {"key": "test-restricted-browser-key"})


if __name__ == "__main__":
    unittest.main()