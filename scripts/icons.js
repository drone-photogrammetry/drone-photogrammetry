"use strict";

/* Rasterize assets/logo.svg into favicon + PWA icons (run at prebuild). */

const fs = require("fs");
const path = require("path");
const sharp = require("sharp");
const pngToIco = require("png-to-ico").default;

const SVG = path.join(__dirname, "..", "assets", "logo.svg");
const OUT = path.join(__dirname, "..", "assets", "icons");
const BG = "#0e7490";
const DENSITY = 640;

function transparent() {
  return { r: 0, g: 0, b: 0, alpha: 0 };
}

async function renderPlain(size, file) {
  await sharp(SVG, { density: DENSITY })
    .resize(size, size, { fit: "contain", background: transparent() })
    .png()
    .toFile(path.join(OUT, file));
}

async function renderToBuffer(size) {
  return sharp(SVG, { density: DENSITY })
    .resize(size, size, { fit: "contain", background: transparent() })
    .png()
    .toBuffer();
}

// Solid-background icon (apple-touch / maskable) with the logo scaled into a safe area.
async function renderOnBg(size, file, scale) {
  const inner = Math.round(size * scale);
  const logo = await renderToBuffer(inner);
  const offset = Math.round((size - inner) / 2);
  await sharp({
    create: { width: size, height: size, channels: 4, background: BG },
  })
    .composite([{ input: logo, top: offset, left: offset }])
    .png()
    .toFile(path.join(OUT, file));
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });

  await renderPlain(32, "favicon-32.png");
  await renderPlain(192, "icon-192.png");
  await renderPlain(512, "icon-512.png");

  // Maskable: logo within the 80% safe zone on a solid theme background.
  await renderOnBg(512, "icon-512-maskable.png", 0.78);

  // Apple touch icon: opaque background (iOS ignores transparency).
  await renderOnBg(180, "apple-touch-icon-180.png", 1);

  // favicon.ico bundles 16/32/48.
  const icoSizes = [16, 32, 48];
  const buffers = [];
  for (const s of icoSizes) buffers.push(await renderToBuffer(s));
  const ico = await pngToIco(buffers);
  fs.writeFileSync(path.join(OUT, "favicon.ico"), ico);

  console.log("Icons generated in assets/icons/");
}

main().catch((err) => {
  console.error("Icon generation failed:", err);
  process.exit(1);
});
