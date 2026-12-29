// Renders the social preview image (public/og.png) from the hero network.  node scripts/make-og.mjs
import { readFileSync } from "node:fs";
import sharp from "sharp";

const hero = readFileSync("public/hero-network.svg", "utf8");
// The still image shows the finished drawing: no animation, strokes fully drawn.
const paths = /<g class="n">([\s\S]*?)<\/g>/.exec(hero)[1].replace(/ style="[^"]*"/g, "").replace(/ pathLength="1"/g, "");
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
<rect width="1200" height="630" fill="#123a6b"/>
<g stroke="#ffffff" stroke-opacity=".06">${Array.from({ length: 30 }, (_, i) => `<path d="M${i * 40} 0V630M0 ${i * 40}H1200"/>`).join("")}</g>
<g transform="translate(430 -40) scale(.62)" fill="none" stroke="#eaf2fb" stroke-linecap="round" stroke-opacity=".8">${paths}</g>
<rect width="760" height="630" fill="url(#g)"/>
<defs><linearGradient id="g" x1="0" x2="1"><stop offset="0" stop-color="#0b2747"/><stop offset=".7" stop-color="#0b2747" stop-opacity=".88"/><stop offset="1" stop-color="#0b2747" stop-opacity="0"/></linearGradient></defs>
<g transform="translate(64 60) scale(1.5)"><rect x="3" y="3" width="26" height="26" rx="3.6" fill="none" stroke="#fff" stroke-width="2.2"/><path d="M16 4v3M16 25v3M4 16h3M25 16h3" stroke="#fff" stroke-width="1.9"/><path d="M11.5 27.9V9.5h8.1l3 3v4.4l-3 3h-8.1" fill="none" stroke="#ffc531" stroke-width="2.4" stroke-linejoin="miter"/><circle cx="11.5" cy="19.9" r="2.4" fill="#0b2747" stroke="#ffc531" stroke-width="1.7"/></g>
<text x="128" y="96" font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="38" fill="#fff">Pafta</text>
<text font-family="Arial Black, Arial, Helvetica, sans-serif" font-weight="900" font-size="72" fill="#fff"><tspan x="64" y="250">NCZ, INP, GeoJSON,</tspan><tspan x="64" y="335">Shapefile, KML.</tspan></text>
<text x="64" y="420" font-family="Arial, Helvetica, sans-serif" font-size="32" fill="#ffc531">Open, edit and convert in the browser.</text>
<text x="64" y="560" font-family="Arial, Helvetica, sans-serif" font-size="24" fill="#ffffff" fill-opacity=".75">Free and open source. Files never leave your computer.</text>
</svg>`;
await sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toFile("public/og.png");
console.log("public/og.png written");
