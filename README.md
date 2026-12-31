# Game Ready Art

A local browser workbench for preparing static Tripo GLBs for a real-time game. Edit a model, compare its materials, build lower-detail meshes, inspect its actual PhysX convex hull and test the body before exporting one GLB. Your models stay on your machine.

[Download the latest portable HTML](https://github.com/jratcliff63367/game-ready-art/releases/latest/download/GameReadyArt.html)

**Model** restores the original materials. **Clay** shows neutral untextured shading. **Wireframe** uses unlit warm white lines. Inspection modes never change the materials saved to the GLB.

## Run

Use Node 22.12+ and a recent WebGL2 browser. The studio starts with a generated calibration mesh. Drop a self-contained GLB anywhere in the window or click **Open GLB**.

```sh
npm ci
npm run dev
```

For a portable version, run **npm run standalone** and open **dist/GameReadyArt.html** in Chromium. No server or network is required for that file. For regular hosting, **npm run build** creates a relative-path site in dist. Serve .mjs as JavaScript and .wasm as application/wasm. The hosted build fetches PhysX on first use. Both versions use the same app.

## Prepare an asset

1. **Scene** — Left-drag to orbit, middle-drag to pan and scroll to zoom. F frames the asset. Source up rotates one of six signed axes to +Y. The ground follows the lowest transformed vertex in LOD 0. Set base to Y = 0 translates the model vertically without moving it horizontally. The grid, floor visibility, exposure and shadows are preview settings.
2. **Material** — Limit the longest edge of all base-color maps. Source images remain available until you open another file. Choose Brushed, Grain or Hammered to add a repeating 2048² grayscale texture. Hold the comparison button to see the original maps without detail. UV0 is required for meaningful tiling. The exporter keeps unchanged embedded PNG and JPEG images in their original encoding.
3. **Mesh** — Set the target base density and up to four additional levels. Click **Build mesh & LODs** to commit. Each target is computed from the imported base mesh, so retries do not compound simplification. Geometry work runs in a dedicated worker with meshoptimizer. Select a row to preview actual counts. UV seams and topology can prevent reaching the requested budget.
4. **Physics** — Generate a hull from the built base, or start simulation to cook it automatically. Overlay uses a depth prepass. Right-drag the hull to pull the body by a spring distance joint in a camera-facing plane. Release to drop. Stop or reset restores the authoring pose. The infinite physics plane remains active when the visible floor is hidden. Reorientation and rebuilding invalidate collision.
5. **Export GLB** — Saves all built levels, current material settings and a single hull in the authored coordinate system. Reopen the export to inspect it. For another reduction pass keep the original file as the high-resolution master.

## Format contract, version 1

- Core glTF 2.0 PBR is the portable fallback. Only Model_LOD0 is referenced by the default scene. Its optional MSFT_lod.ids references Model_LOD1 through Model_LOD4 in descending detail. Each group contains one mesh per source primitive. Consumers choose distance thresholds.
- Root extras.gameReadyArt carries version, up, physics and optional detail. A material's extras.gameReadyArtDetail references the same detail recipe. The image field is an index into images, pointing to a single-channel 8-bit PNG buffer view in the same GLB. Sample its red channel as linear data with repeat and mipmaps. Before lighting, add gain × sample(uv0 × tile) to the linear base color. The recipe is app-specific. Generic glTF viewers may ignore it. Duatiu needs a reader for this metadata. Detail can raise overall brightness and cannot reconstruct lost features.
- physics.mass is in kilograms. Each convex entry in physics.shapes holds flat xyz vertices in Y-up metres and triangles in indices. These are the triangulated cooked hull in asset space after applying the model transform. Do not apply the node transform to them again. constraints and filters are reserved empty arrays. The preview plane, drag joint, and live body pose are transient. Reopening displays stored geometry. Simulating recooks from the base with PhysX.
- This release flattens static mesh transforms and preserves PBR material assignments. It is intended for self-contained triangle GLBs like Tripo exports. It does not round-trip arbitrary custom extensions, cameras, animation, skins, morph targets or scene hierarchies. No Draco or KTX2 decoder is bundled. One convex hull bridges gaps between disconnected parts. Remove unwanted debris first. Convex decomposition and skeletal rigging are future work.

## Verify

```sh
npm run standalone
npx playwright install chromium
npm test
# Optional single-primitive Tripo fixture
node tests/check.mjs /path/to/model.glb
```

Set CHROME to use an existing Chromium executable. The browser check exercises axis conversion, origin alignment, detail, texture reduction, worker simplification, physics, mouse interaction, binary export and reopening. Check physics visually on target hardware before shipping.

## Licensing

Project code is MIT. See LICENSE and public/THIRD_PARTY.txt for dependency notices. No Tripo model or credentials are bundled.
