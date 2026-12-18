# GeoFS Airbus A350 OIS / EFB + MFD + Realism (v9.5.0)

A single Tampermonkey/userscript mod combining three systems for the GeoFS Airbus A350 cockpit:

1. **OIS / EFB (Display 1)** — Texture-composited cockpit EFB with Jeppesen/Lido-style OANS airport display and exact 3D Möller–Trumbore ray-triangle click picking.
2. **Standalone MFD (Display 2)** — Zero-lag dual-pane `Cesium.Primitive` multifunction display (`1024×640`) with pages for `FMS 1`, `FMS 2`, `SURV`, `FCU BKUP`, `CHECKLIST`, `MONITOR`, and `REALISM`, plus raycast picking, an on-screen scratchpad, and a 2D pop-out mirror (`Alt+M`).
3. **Integrated Civil Aviation Realism Engine** — Embedded GPWS, predictive terrain awareness, takeoff/approach/config monitors, V1/VR and flight callouts, TCAS traffic/RA logic, cabin PA, dispatch/flight-plan tracking, scoring, and landing debrief, controlled directly from the MFD `REALISM` page.

---

## Requirements & Installation

- **Userscript manager:** Tampermonkey (or equivalent supporting `@grant GM_xmlhttpRequest`, `@grant unsafeWindow`, `@require`, `@connect`, and `@noframes`).
- **Supported URLs:**
  - `https://geo-fs.com/geofs.php*`
  - `https://www.geo-fs.com/geofs.php*`
  - `https://beta.geo-fs.com/geofs.php*`
- **Install:** Create a new userscript in your manager, paste the full contents of `GeoFS Airbus A350 OIS - EFB + MFD + Realism (v9.5)-9.5.0.txt`, save, and load GeoFS with the Airbus A350.
- **External dependency (`@require`):**
  - `https://www.gstatic.com/draco/versioned/decoders/1.5.7/draco_decoder.js` (used for Draco-compressed glTF cockpit geometry extraction).
- **Execution timing:** `@run-at document-idle`, `@noframes`.

---

## Permissions & External Endpoints

| Directive / Domain | Purpose |
| --- | --- |
| `GM_xmlhttpRequest` | Cross-origin fetches for OurAirports CSVs, Overpass OSM data, and Nominatim reverse geocoding |
| `unsafeWindow` | Accesses `geofs` runtime (`PAGE.geofs`, `PAGE.controls`); falls back to `window` |
| `cdn.jsdelivr.net`, `raw.githubusercontent.com` | Global OurAirports `airports.csv` / `runways.csv` mirrors |
| `overpass-api.de`, `overpass.kumi.systems`, `maps.mail.ru`, `overpass.private.coffee` | OpenStreetMap airport/taxiway lookup (Overpass) |
| `nominatim.openstreetmap.org` | Reverse-geocoded airport name lookup (throttled to 1 req / 10 s, `accept-language=en`) |
| `*` | Catch-all `@connect` fallback in the userscript header |

---

## Key Features & Controls

- **OIS / EFB (Display 1):** Rendered onto cockpit `2048×2048` texture layers (`mainbrd`, `pedestal`, `ovhd`, etc.) and driven via 3D ray-triangle picking (`createProjector` / `handleOisClick`).
- **Standalone MFD (Display 2):** Rendered at `1024×640` via a standalone `Cesium.Primitive` updated on a `100 ms` (~10 Hz) timer (`MFD_RENDER_INTERVAL_MS`). Background redraws are paused while `document.hidden` is true unless the pop-out window is open.
- **2D Pop-Out Mirror:** Press **`Alt+M`** to open the 2D mirrored MFD window. Hover redraws are coalesced with `requestAnimationFrame` to avoid excessive repaints.
- **Scratchpad:** Numeric/text entry overlay (`openMfdScratchpad`) used for interactive MFD fields including V1, VR, and decision height.
- **V1 / VR Entry & Sync:** Both the `PERF` page and `REALISM` page validate V-speeds through the same handler (`applyVSpeedEdit`): range `0–400 kt`, and when both are non-zero, `VR >= V1`. Values stay synchronized between `MFD_STATE.perf` and the Realism engine's per-aircraft store (including auto-learned values flowing back to `PERF`).
- **Realism Controls on MFD `REALISM` Page:**
  - Volume `- VOL` / `+ VOL` controls flanking a non-interactive `VOL xx%` readout.
  - Aircraft profile override cycle (`AUTO` → `FORCED ON` → `FORCED OFF`), reporting `NO TELEMETRY YET - NOT APPLIED` if telemetry is not ready.
  - V1, VR, and Decision Height (`decisionHeight`, clamped `0–1000`) inputs, plus gear-up grace time (`gearUpGraceSec`, clamped `2–30`).
- **Auto-Reset on Aircraft/Cockpit Switch:** `watch()` continuously monitors `isA350CockpitReady()`, `PAGE.geofs.aircraft.instance`, and the scene graph, disposing stale sessions and re-initializing cleanly.

---

## Removing the Realism Engine

The entire Realism engine is isolated between these two markers at the top of the script (lines 25–2510):

- `// REALISM ADD-ON START`
- `// REALISM ADD-ON END`

Deleting everything between those markers cleanly removes all audio, GPWS, callouts, TCAS, and debrief features. The OIS/MFD host guards all calls with optional chaining (`realism?.`) and continues operating normally without it.

---

## Storage & Migration

- **Primary MFD storage key (`localStorage`):** `geofs_a350_mfd_v95_state`
- **Legacy migration key (read-only fallback):** `geofs_a350_mfd_v9_state` — loaded automatically if `geofs_a350_mfd_v95_state` is absent, then persisted under the new key on the next save.
- **Realism settings/V-speed/override keys:** Managed by `Settings`, `VSpeeds`, and `AircraftProfile` (lines 277–426; inspect those classes directly if you need to clear or back up individual keys).

---

## Files in This Package / Lineage

| File | Version | Lines | Size | Notes |
| --- | --- | ---: | ---: | --- |
| `GeoFS Airbus A350 OIS - EFB + MFD (v8)-9.3.0 (1).txt` | `9.3.0` | 7,967 | 340,621 chars | Earlier combined build; lacked `@noframes` and bare `geo-fs.com` match |
| `GeoFS Civil Aviation Realism Suite-2.2.0.txt` | `2.2.0` | 3,112 | 144,804 chars | Standalone realism suite (MIT, `@author ismailovisroilzhon-aloliz`, `@grant none`, `window.GeoFSCivSuite`, `Alt+Shift+H`) |
| `GeoFS_A350_OIS_MFD_Realism_v9.4.0.user.js` | `9.4.0` | 8,159 | 352,390 chars | Integrated realism moved to top block; added `@noframes` and `https://geo-fs.com/geofs.php*` |
| `GeoFS Airbus A350 OIS - EFB + MFD + Realism (v9.5)-9.5.0.txt` | `9.5.0` | 8,359 | 363,391 chars | Current release (telemetry, V-speed sync, gear learning, async CSV indexing, pop-out & lifecycle fixes) |

---

## Console Logs & Troubleshooting

Look for `[A350 OIS v9.5]` messages in browser DevTools:

- `OurAirports global index ready (<airports> airports, <runways> runways in <ms> ms)` — Confirms async global CSV parsing completed without blocking the sim.
- `generateMipmap failed (continuing without mips)` — Non-fatal WebGL mipmap fallback.
- `Could not extract 3D corners from cockpit.glb` / `Exact glTF OIS triangles unavailable; using fallback OIS_CORNERS.` — glTF corner extraction failed; Display 1 fell back to built-in coordinates.
- `Realism engine failed to start (OIS/MFD continue without it)` — Realism threw during init; OIS and MFD remain active.
- `too many render errors, disposing session.` — Reached `MAX_CONSECUTIVE_RENDER_ERRORS` and safely disposed the session.
- **No sound on load:** Browser autoplay policies leave `AudioContext` suspended until a user interaction. In v9.5.0, queued callouts remain queued until TTL expires and `ctx.resume()` triggers `pump()` once unlocked.
- **No V-speed changes applied right after spawn:** When engine telemetry is not yet ready, edits save to `MFD_STATE.perf` and display `SAVED - APPLIES WHEN TELEMETRY READY`; `syncRealismVSpeeds()` pushes them once `realism.getVSpeeds()` returns data.

---

## Known Limitations / Items to Verify in Source

- `readFlight()` (OIS display) still maps `ac.animationValue?.ktas` to `gsKt` (unlike `readMfdTelemetry()`, which prioritizes `groundSpeedKnt`).
- `fetchNominatimAirportName()` cannot set a custom `User-Agent` via standard browser `fetch()`, so v9.5.0 relies on a 10 s throttle and `Accept-Language: en` (note the code comment pointing out `GM_xmlhttpRequest` is the only path permitted to send `User-Agent`).
- `resolveMfdGear()` reports `DOWN` (`< 0.1`), `UP` (`> 0.9`), and `TRANS` (between).
- The following areas from the earlier code review did **not** appear in the `v9.4.0 → v9.5.0` diff, so confirm their current state in source if you intend to address them: `ensureOurAirportsLoaded()` retry backoff (line 3052), `TerrainAwareness` duplicate `g:terrain` key (line 1442), `Telemetry` EMA reset on teleport (line 427), `gearMoved` gating when `gearRefAssumed` is `true` (line 555+), and `Callouts` priority order for simultaneous takeoff callouts (line 1225).
