/* Purple Heart Limo — browser-side driving distance for live pricing.
 *
 * The static site has no server, so routes are computed in the browser:
 *   - coordinates come from the Google Places selection (data-lat/data-lon on
 *     the address field); typed-only addresses are looked up with the public
 *     OpenStreetMap Nominatim geocoder;
 *   - driving distance/time comes from the public OSRM router.
 * Results keep the shape the pricing code used before:
 *   { meters, miles, seconds, minutes, source }
 *
 * Hub coordinates are rounded to about a kilometre so no operating address is
 * published; that precision does not change the hourly positioning estimate.
 */
(function (root) {
  'use strict';

  var OSRM = 'https://router.project-osrm.org/route/v1/driving/';
  var NOMINATIM = 'https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=us&q=';
  var HUBS = [
    { name: 'Austin', lat: 30.27, lon: -97.74 },
    { name: 'Dallas\u2013Fort Worth', lat: 32.78, lon: -96.80 },
    { name: 'Houston', lat: 29.78, lon: -95.62 }
  ];
  var HUB_FREE_MILES = 60;
  var TIMEOUT_MS = 12000;
  var geoCache = {};
  var routeCache = {};

  function withTimeout(url) {
    var options = { headers: { Accept: 'application/json' } };
    if (root.AbortSignal && typeof root.AbortSignal.timeout === 'function') {
      options.signal = root.AbortSignal.timeout(TIMEOUT_MS);
    }
    return root.fetch(url, options).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
  }

  function validPoint(point) {
    return point && Number.isFinite(point.lat) && Number.isFinite(point.lon) &&
      Math.abs(point.lat) <= 90 && Math.abs(point.lon) <= 180;
  }

  /* Coordinates the address autocomplete stored on a matching input. */
  function selectedPoint(address) {
    var doc = root.document;
    if (!doc || !address) return null;
    var fields = doc.querySelectorAll('input');
    for (var i = 0; i < fields.length; i++) {
      var field = fields[i];
      if ((field.value || '').trim() !== String(address).trim()) continue;
      var point = { lat: Number(field.dataset && field.dataset.lat), lon: Number(field.dataset && field.dataset.lon) };
      if (validPoint(point)) return point;
    }
    return null;
  }

  function geocode(address) {
    var key = String(address || '').trim();
    if (!key) return Promise.resolve(null);
    var picked = selectedPoint(key);
    if (picked) return Promise.resolve(picked);
    if (geoCache[key]) return geoCache[key];
    geoCache[key] = withTimeout(NOMINATIM + encodeURIComponent(key)).then(function (rows) {
      if (!Array.isArray(rows) || !rows.length) return null;
      var point = { lat: Number(rows[0].lat), lon: Number(rows[0].lon) };
      return validPoint(point) ? point : null;
    }).catch(function () {
      delete geoCache[key];
      return null;
    });
    return geoCache[key];
  }

  function routeBetween(a, b) {
    var key = [a.lat, a.lon, b.lat, b.lon].join(',');
    if (routeCache[key]) return routeCache[key];
    var url = OSRM + a.lon + ',' + a.lat + ';' + b.lon + ',' + b.lat + '?overview=false';
    routeCache[key] = withTimeout(url).then(function (data) {
      var route = data && Array.isArray(data.routes) && data.routes[0];
      if (!route) throw new Error('no_route');
      var meters = Math.round(Number(route.distance) || 0);
      var seconds = Math.round(Number(route.duration) || 0);
      return {
        meters: meters,
        miles: Math.round((meters / 1609.34) * 10) / 10,
        seconds: seconds,
        minutes: Math.round(seconds / 60),
        source: 'osrm'
      };
    }).catch(function (error) {
      delete routeCache[key];
      throw error;
    });
    return routeCache[key];
  }

  /* Driving route between two addresses (optionally with known points). */
  function route(origin, destination, originPoint, destinationPoint) {
    return Promise.all([
      validPoint(originPoint) ? originPoint : geocode(origin),
      validPoint(destinationPoint) ? destinationPoint : geocode(destination)
    ]).then(function (points) {
      if (!points[0] || !points[1]) throw new Error('no_route');
      return routeBetween(points[0], points[1]);
    });
  }

  function haversineMiles(a, b) {
    var rad = Math.PI / 180;
    var dLat = (b.lat - a.lat) * rad;
    var dLon = (b.lon - a.lon) * rad;
    var h = Math.pow(Math.sin(dLat / 2), 2) +
      Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.pow(Math.sin(dLon / 2), 2);
    return 3958.8 * 2 * Math.asin(Math.sqrt(h));
  }

  /* Anchor hub = the hub nearest either end of the trip; the result is the
     drive from that hub to the far end of the trip. */
  function positioning(pickup, dropoff) {
    return Promise.all([geocode(pickup), dropoff ? geocode(dropoff) : Promise.resolve(null)])
      .then(function (points) {
        var p = points[0];
        var d = points[1];
        if (!p || (dropoff && !d)) throw new Error('no_route');
        var best = null;
        HUBS.forEach(function (hub) {
          var hp = haversineMiles(hub, p);
          var hd = d ? haversineMiles(hub, d) : hp;
          var score = Math.min(hp, hd);
          if (!best || score < best.score) best = { score: score, hub: hub, hp: hp, hd: hd };
        });
        var far = d && best.hd > best.hp ? d : p;
        return routeBetween(best.hub, far).then(function (result) {
          var out = {};
          for (var k in result) out[k] = result[k];
          out.hub = best.hub.name;
          out.free_miles = HUB_FREE_MILES;
          return out;
        });
      });
  }

  /* Hourly service is quoted live only when the pickup can be located and
     driven to from a hub; otherwise the page asks the visitor to contact us. */
  function hourlyAvailable(pickup) {
    return positioning(pickup, '').then(function () { return true; }, function () { return false; });
  }

  root.PHLRouting = {
    route: route,
    positioning: positioning,
    hourlyAvailable: hourlyAvailable,
    selectedPoint: selectedPoint
  };
}(typeof self !== 'undefined' ? self : this));
