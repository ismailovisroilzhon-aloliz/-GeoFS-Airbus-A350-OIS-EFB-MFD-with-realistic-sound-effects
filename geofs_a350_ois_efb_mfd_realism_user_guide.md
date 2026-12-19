# GeoFS Airbus A350 OIS / EFB + MFD + Realism (v1.0) — User Guide

**GeoFS Airbus A350 OIS / EFB + MFD + Realism (v1.0)** replaces the static A350 cockpit screens on `geo-fs.com` (`geofs.php`, including `www` and `beta`) with two interactive displays—the left-side **OIS** and the center-pedestal **dual-pane MFD** (`FMS 1` / `FMS 2`)—paired with your existing Realism Suite running headless underneath.

---

## Integration with Your Existing Realism Suite

* **Embedded headless engine:** Your standalone **GeoFS Civil Aviation Realism Suite** (formerly v2.2.0, now `3.0.0-integrated`) is built directly into the script between the `REALISM ADD-ON START` and `REALISM ADD-ON END` markers.
* **No separate overlay or `Shift+B`:** The old 2D floating UI and the `Shift+B` spoiler-arming shortcut are removed; all callouts, GPWS, TCAS, audio, V-speed, profile override, and PIREP controls now live inside the MFD's **`REALISM`** page.
* **Cleanly removable:** Because the OIS/MFD code guards realism calls with `realism?.`, deleting everything between the `START` and `END` markers strips out the realism features while keeping both displays working (the `REALISM` page will simply read `ENGINE NOT LOADED`).
* **Automatic one-time migration:** Existing settings, V-speeds, flight history, and aircraft overrides migrate once from the legacy `geofsCivSuite.*` `localStorage` keys into isolated `geofsMfdRealism.*` keys (`settings.v1`, `vspeeds.v1`, `history.v1`, `aircraftOverride.v1`). **`AUDIO MASTER` is always reset to `OFF` on load/migration** so it does not override aircraft sound packs until you enable it.
* **Route integration:** The realism `Dispatch` module accepts an external route override from the active MFD flight plan and falls back to `geofs.flightPlan` (`waypointArray`, `waypoints`, `route`, or `points`).

---

## What Each Display Does

### Display 1 — OIS / EFB (Left Side Console)
* **Top bar:** Shows active ICAO/runway (e.g., `OIS | UCFM RWY 26`), `HDG`, `GS`, and `ALT`.
* **Sidebar tabs (`CHKL`, `PERF`, `INFO`):** An 11-item preflight normal checklist with a `RESET CHECKLIST` button (`CHKL`), a quick flap-based takeoff card (`PERF`), and live aircraft/position readouts (`INFO`).
* **OANS Airport Ground Chart:** A Jeppesen/Lido-style moving airport map using the global **OurAirports** CDN index for instant worldwide runways/ICAOs, plus GeoFS internal runways and optional **OpenStreetMap Overpass/Nominatim** lookups for real taxiways and airport names. It displays runways with threshold bars, taxiways (real or synthesized parallel), range rings, a North marker, and a bottom-right airport/runway card.
* **Right map bar:** `+` / `-` zoom between `0.25`, `0.5`, `1.0`, `2.0`, and `5.0 NM` (yellow taxiway centerlines appear at `<= 0.5 NM`), `N` / `H` switches **North Up / Heading Up**, and `L` / `D` switches **Light / Dark** chart theme.
* **Bottom softkeys:** `OIS MENU` and `CHK LIST` open `CHKL`; `T.O. PERF` opens `PERF`; `FLT FOLDER` and `OANS MAP` open `INFO`.

### Display 2 — Lower MFD (Center Pedestal, Dual-Pane)
Mounted as a standalone `Cesium.Primitive` 2 mm in front of the pedestal (never writing to the mainboard texture atlas), split into two independent panes via each pane's top-left dropdown (`FMS 1 ▾`, `FMS 2 ▾`). Press **`Alt+M`** to toggle the 2D pop-out mirror window (the old bottom-left floating button is removed).

| System | Purpose & Main Controls |
| :--- | :--- |
| **`FMS 1` / `FMS 2`** | Six shared-data tabs: **`ACTIVE`** (route strip, `FROM / TO`, `SYNC GEOFS PLAN`, scrollable 8-row waypoint table with `DIR`/`DEL`, `+ ADD WPT`, `CLR PLN`, route profile), **`POSITION`** (live IRS/GNSS, wind, nearest aerodrome, editable BARO `hPa`/`inHg`), **`SEC INDEX`** (copy/swap/delete secondary flight plan + quick jumps), **`DATA`** (`A/C STATUS`, quick-edit flight ident/ICAO, live fuel/weight/waypoint counts), **`INIT`** (flight prep fields + BARO), and **`PERF`** (phase strip, editable `V1`/`VR`/`V2`/`VAPP`/`TRANS ALT`/`FLEX TEMP`, reference speeds, embedded AP controls) |
| **`SURV`** | Tactical heading-up compass rose with green ground-track line and dashed magenta bearing line to the active waypoint, live AGL/attitude/AOA/wind readouts, plus XPDR (`STBY`/`AUTO`/`ON`), 4-digit octal squawk, TCAS selector, `WXR RADAR`, and `TERRAIN` toggles |
| **`FCU BKUP`** | Dedicated backup autopilot interface with `-`/`+` step and `SET VALUE` buttons for SPD, HDG, ALT, and V/S, plus an `AP 1` engage/disengage button |
| **`CHECKLIST`** | 7-stage interactive Airbus checklist (`BEFORE START`, `TAXI`, `BEFORE T/O`, `CLIMB`, `APPROACH`, `LANDING`, `PARKING`) with `RESET PAGE`, `RESET ALL`, and `NEXT C/L ▸` |
| **`MONITOR`** | Live bars for thrust, speedbrake, flaps/slats, and RPM/N1, plus gear/brake/phase/speed readouts and an auto-starting flight timer & distance counter (`RESET`) |
| **`REALISM`** | Full control panel for the integrated suite: 12 feature toggles (`AUDIO MASTER`, `TCAS RADAR`, `MONITOR VISUALS`, `TERRAIN AHEAD`, `T/O`, `CLIMB`, `DESCENT`, `APPROACH` callouts, `GEAR WARN`, `GPWS ALERTS`, `TCAS AUDIO`, `CABIN PA`), editable `V1`, `VR`, and `DEC HEIGHT` (0–1000 ft AGL), `- VOL`/`+ VOL` (10% steps), `TEST AUDIO`, `A/C` profile override (`AUTO` / `FORCED ON` / `FORCED OFF`), `COPY PIREP`, score/comfort/landing debrief, TCAS status, and up to 3 active alerts |

> **Note:** Clicking any cyan editable field on the MFD opens a scratchpad modal—press `ENTER` to confirm or `ESC`/click outside to cancel; keyboard input is captured so GeoFS hotkeys will not fire while typing.

---

## How to Use It (Quick Workflow)

1. **Switch to cockpit/VC view:** Wait a few seconds after spawning for the global OurAirports index and optional taxiway data to load onto the OIS chart.
2. **Arrange your panes:** Keep one MFD pane on `FMS 1` (`ACTIVE` or `INIT`) and the other on `REALISM` or `MONITOR`—or press `Alt+M` for the 2D pop-out mirror if the pedestal is hard to read from your seat.
3. **Preflight:** Run through `OIS` **`CHKL`** and zoom the OANS chart for taxi. On the MFD, set `FROM / TO`, click **`SYNC GEOFS PLAN`** (or add waypoints manually with `IDENT, LAT, LON, ALT`), and adjust V-speeds on **`PERF`** or **`REALISM`**.
4. **Enable audio if desired:** On **`REALISM`**, switch **`AUDIO MASTER`** to **`ON`** and click **`TEST AUDIO`** to unlock browser audio and verify GeoFS sound isn't muted.
5. **In flight & post-flight:** Step through **`CHECKLIST`**, use **`SURV`** and **`FCU BKUP`** as needed, watch **`MONITOR`** for control positions/flight time, and click **`COPY PIREP`** on **`REALISM`** after landing.

---

## Where to Pay Attention (Gotchas & Limitations)

* **Audio is OFF by default and obeys GeoFS mute:** `AUDIO MASTER` starts off until enabled. Audio also stays silent whenever GeoFS is muted (`S` key) or paused, and Web Audio stays locked until you click the cockpit or press `TEST AUDIO`. Audio MP3s lazy-load from GitHub (`GeoFS-Civil-Aviation-Realism-Suite/main/audio`) with browser speech synthesis as fallback (including for the post-liftoff `Negative rate` callout until an MP3 is uploaded). **`CABIN PA`** is experimental and plays chimes only—no spoken PA.
* **3D clicking requires cockpit view:** Both raycasters ignore clicks whenever you are outside the cockpit/VC camera.
* **Aircraft profile detection:** Realism automatically disables itself for non-airliners (fighters, GA, business jets, helicopters, or unrecognized names). Use **`A/C: AUTO`** on the `REALISM` page to cycle to `FORCED ON` if an airliner isn't detected.
* **Visual-only vs. active controls:**
  * Checklists on both displays are memory aids only and do not flip aircraft switches.
  * The **`SURV`** page's `XPDR`, squawk, `TCAS`, `WXR RADAR`, and `TERRAIN` toggles save locally for display only—they do **not** control the Realism TCAS engine or draw weather/terrain overlays. Toggle actual TCAS and terrain look-ahead on the **`REALISM`** page.
  * **OIS `PERF`** only shows simple flap-based estimates (`CONF 1`/`1+F`/`2`, fixed `+54 °C` flex and `UP 0.8` trim)—it does **not** pull the custom `V1`/`VR` values entered on the MFD.
  * MFD `V1`/`VR` edits on `PERF` and `REALISM` share the same edit flow; if you edit them before engine telemetry connects, the MFD saves them and warns that they will apply once telemetry is ready.
* **Airborne spawns & gear sense:** GeoFS normally uses `gearPosition = 0` for extended, though some aircraft invert it. Both displays learn the "down" position on the ground (`< 50 kt`); if you spawn mid-air, they assume the standard convention after 2 seconds and correct it on first touchdown.
* **Autopilot & terrain dependencies:** `FCU BKUP` and `PERF` AP controls only work when GeoFS exposes `geofs.autopilot` (otherwise showing `---` / `READ-ONLY`). Forward terrain alerts stay in `TREND` mode until ground altitude probes validate against `geofs.api.getGroundAltitude` (or fallbacks).
* **Network & persistence:** External requests (`cdn.jsdelivr.net`, `raw.githubusercontent.com`, Overpass mirrors, Nominatim throttled to once per 10 s, and `gstatic.com` Draco decoder if needed) require the userscript `@connect` / `@require` permissions to succeed; if Overpass is rate-limited, OANS smoothly falls back to synthesized parallel taxiways. MFD state persists under `geofs_a350_mfd_v95_state` (legacy read fallback `geofs_a350_mfd_v9_state`), and the last 20 PIREPs save automatically to `geofsMfdRealism.history.v1` when parking after landing.
* **A350-only geometry:** Screen UV coordinates and the standalone MFD 3D quad are calibrated specifically for the GeoFS Airbus A350 cockpit model (`cockpit.glb`) and will not align on other aircraft.
