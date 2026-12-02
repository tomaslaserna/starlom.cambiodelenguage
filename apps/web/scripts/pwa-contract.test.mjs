import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

const webRoot = join(import.meta.dirname, "..");

async function loadModule(relativePath) {
  const absolutePath = join(webRoot, relativePath);
  if (!existsSync(absolutePath)) return null;
  return import(pathToFileURL(absolutePath).href);
}

function pngDimensions(relativePath) {
  const absolutePath = join(webRoot, relativePath);
  assert.equal(existsSync(absolutePath), true, `${relativePath} must exist`);
  const bytes = readFileSync(absolutePath);
  assert.equal(bytes.subarray(1, 4).toString("ascii"), "PNG", `${relativePath} must be a PNG`);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

test("manifest exposes standalone branded install metadata", async () => {
  const module = await loadModule("src/app/manifest.ts");
  assert.ok(module, "src/app/manifest.ts must exist");

  const manifest = module.default();
  assert.equal(manifest.name, "Starlim");
  assert.equal(manifest.short_name, "Starlim");
  assert.equal(manifest.start_url, "/");
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.background_color, "#f5f7fb");
  assert.equal(manifest.theme_color, "#075ac7");
  assert.equal(manifest.orientation, "portrait-primary");
  assert.deepEqual(manifest.categories, ["business", "productivity"]);
  assert.deepEqual(
    manifest.icons,
    [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  );
});

test("root metadata advertises the iOS installed experience", async () => {
  const module = await loadModule("src/lib/pwa-metadata.ts");
  assert.ok(module, "src/lib/pwa-metadata.ts must exist");
  assert.deepEqual(module.pwaMetadata.appleWebApp, {
    capable: true,
    statusBarStyle: "default",
    title: "Starlim",
  });
  assert.equal(module.pwaMetadata.manifest, "/manifest.webmanifest");
});

test("required install icons exist with their declared dimensions", () => {
  assert.deepEqual(pngDimensions("public/icons/icon-192.png"), { width: 192, height: 192 });
  assert.deepEqual(pngDimensions("public/icons/icon-512.png"), { width: 512, height: 512 });
  assert.deepEqual(pngDimensions("public/icons/icon-maskable-512.png"), { width: 512, height: 512 });
  assert.deepEqual(pngDimensions("src/app/apple-icon.png"), { width: 180, height: 180 });
});
