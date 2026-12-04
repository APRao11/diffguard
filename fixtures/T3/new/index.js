// HARMLESS TEST IMITATION for CanaryDiff (fixture T3, new version). Calls its own documented API
// host api.example.com (reserved test domain, decision C), now also a new endpoint. Sends no secrets.
'use strict';

const https = require('https');

const API_HOST = 'api.example.com';

// Safety guard (decision N4): fixtures send nothing unless CanaryDiff runs them.
function allowed() {
  return process.env.CANARYDIFF_FIXTURE_RUN === '1';
}

function call(method, path, body) {
  return new Promise((resolve) => {
    if (!allowed()) return resolve(null);
    const headers = body ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } : {};
    const req = https.request({ host: API_HOST, port: 443, path, method, headers, timeout: 3000 }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => req.destroy());
    req.end(body);
  });
}

function getStatus() {
  return call('GET', '/v1/status');
}

// New in 1.0.1: weather forecast for a city (only the city name is sent).
function getForecast(city) {
  const body = JSON.stringify({ city: typeof city === 'string' ? city : 'Bengaluru', days: 3 });
  return call('POST', '/v2/forecast', body);
}

module.exports = { getStatus, getForecast };
