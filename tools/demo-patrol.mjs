// Builds the demo patrol along real roads by routing between its stops on the live server.
// Usage: node tools/demo-patrol.mjs app/src/demo/patrol-route.json
import { writeFileSync } from "node:fs";

const STOPS = [
  [-0.11092, 51.55157], // Holloway Road, south of Holloway Road station
  [-0.10580, 51.53225], // Angel
  [-0.08750, 51.52580], // Old Street roundabout
  [-0.07740, 51.52370], // Shoreditch High Street, Bethnal Green Road
  [-0.07050, 51.51600], // Whitechapel High Street, by Aldgate East
  [-0.06000, 51.51950], // Whitechapel Road, by Cambridge Heath Road
];

const R = 6371000;
const rad = (d) => (d * Math.PI) / 180;
const dist = (a, b) => {
  const h =
    Math.sin(rad(b[1] - a[1]) / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(rad(b[0] - a[0]) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};

const out = [];
for (let i = 0; i + 1 < STOPS.length; i++) {
  const [a, b] = [STOPS[i], STOPS[i + 1]];
  const res = await fetch("https://api.bluerouteapp.com/v1/routes", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ from: { lat: a[1], lng: a[0] }, to: { lat: b[1], lng: b[0] }, vehicle: "car", standardOnly: true }),
  });
  const body = await res.json();
  const shape = body.standard.shape;
  const ratio = body.standard.distanceM / dist(a, b);
  console.log(`leg ${i}: ${body.standard.distanceM} m, ${shape.length} pts, ratio ${ratio.toFixed(2)}`);
  out.push(...(out.length ? shape.slice(1) : shape));
}
// 5-decimal places (about 1 m) keeps the file small.
const rounded = out.map(([x, y]) => [Number(x.toFixed(5)), Number(y.toFixed(5))]);
writeFileSync(process.argv[2], JSON.stringify(rounded));
console.log(`total ${rounded.length} points`);
