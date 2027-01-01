// Browser version of LiveMap, so the app can be previewed without a phone
// build. Same props and behaviour as LiveMap.tsx, using maplibre-gl.
import "maplibre-gl/dist/maplibre-gl.css";
import "./mapControls.web.css";

import { Asset } from "expo-asset";
import maplibregl from "maplibre-gl";
import { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { DEMO_MODE, MAP_STYLES, region } from "../config";
import { useImageryOffered } from "./imagery";
import { hasEmer, useFlash } from "./useFlash";
import { hasLayer, sourceOf } from "./mapSafe";
import { useMapData } from "./useMapData";
import { useTransportLines } from "./transportLines";
import { SERVICES_BADGE_LAYER } from "./mapServices";
import { useSearch } from "../search/SearchProvider";
import { lookToDraw, useMapStyle } from "./mapLooks";
import { useAddedDoors } from "../doors/addedDoors";
import { tappedBuilding } from "../doors/doors";
import { demoBoroughLabels, demoMapStyle } from "../demo/demoMapStyle";
import { useLocation } from "../location/LocationProvider";
import { useSession } from "../session/SessionProvider";
import { colors, fonts } from "../theme";
import { glider, type Pose } from "./glide";
import {
  ARROW_LAYOUT,
  boundsOf,
  cameraFor,
  easeBearing,
  LABEL_LAYOUT,
  labelPaint,
  labelsNear,
  outsideArea,
  kmBetween,
  LABELS_MOVE_KM,
  BLOCK_LABEL_FILTER,
  BLOCK_LABEL_MIN_ZOOM,
  ESTATE_LABEL_FILTER,
  ESTATE_LABEL_LAYOUT,
  ESTATE_LABEL_MIN_ZOOM,
  TEAM_CIRCLE_PAINT,
  TEAM_DOT_FILTER,
  TEAM_LABEL_FILTER,
  EMER_FILTER,
  emerPaint,
  SEARCH_EDGE_FILTER,
  SEARCH_EDGE_PAINT,
  SEARCH_COVERED_FILTER,
  SEARCH_COVERED_LAYOUT,
  SEARCH_COVERED_PAINT,
  TEAM_LABEL_LAYOUT,
  teamLabelPaint,
  HOUSE_NUMBER_LAYER,
  HOUSE_NUMBER_MIN_ZOOM,
  HOUSE_NUMBER_TAP_PX,
  nearestHouseNumber,
  HOUSE_NUMBER_SOURCE_LAYER,
  ADDED_DOOR_LAYER,
  addedDoorLayout,
  addedDoorPaint,
  BUILDING_SOURCE_LAYER,
  BUILDING_TAP_LAYER,
  BUILDING_TAP_PAINT,
  BUILDING_TAP_PX,
  NUMBER_TAP_LAYER,
  NUMBER_TAP_PAINT,
  houseNumberLayout,
  houseNumberPaint,
  ROAD_NAME_SOURCE,
  ROAD_NAME_SOURCE_LAYER,
  roadNameLayout,
  roadNamePaint,
  speedZoom,
  EMPTY_COLLECTION,
  FIT_DELAY_MS,
  FIT_PADDING,
  LOOK_AHEAD,
  MARKER_CIRCLE_PAINT,
  MARKER_MIN_ZOOM,
  MARKER_LABEL_LAYOUT,
  MARKER_LABEL_PAINT,
  DESTINATION_NUMBER_LAYOUT,
  DESTINATION_NUMBER_PAINT,
  RESTRICTION_CIRCLE_PAINT,
  RESTRICTION_LABEL_LAYOUT,
  RESTRICTION_LABEL_PAINT,
  ROUTE_CASING_PAINT,
  ROUTE_LINE_PAINT,
  type LiveMapProps,
  type MarkerProperties,
  VEHICLE_IMAGE,
  vehicleFeature,
} from "./mapShared";
import { MapButtons } from "./MapButtons";
import { useThemed } from "../textSize";

const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
export function LiveMap({
  headingUp = false,
  view: viewProp,
  viewControl = false,
  restrictions,
  autoZoom = false,
  zoomControl = false,
  roadNames = false,
  houseNumbers = true,
  doorNumbers = false,
  destinationNumber = null,
  labels,
  team,
  vehicleArrow = false,
  followZoom = 15,
  compact = false,
  overlayTop = 0,
  overlayBottom = 0,
  routes = [],
  lookAhead = false,
  onWhereAmI,
  destination,
  onLongPress,
  onPress,
  buildingTaps = false,
  fitTo,
  markers,
  onMarkerPress,
  onTeamPress,
  snapTo,
}: LiveMapProps) {
  const styles = useThemed(baseStyles);
  const { fix, facing } = useLocation();
  const { mapTheme, mapLook, transport, services: servicesOn } = useSession();
  const { services } = useSearch();
  // For layers re-added on each style load: the theme now, not when the map was made.
  const theme = useRef(mapTheme);
  const doorsShown = useRef(doorNumbers);
  useEffect(() => {
    theme.current = mapTheme;
  }, [mapTheme]);
  const view = viewProp ?? (headingUp ? "heading" : "north");
  // The +/− buttons nudge the following zoom; auto-zoom adds the speed's.
  const [zoomOffset, setZoomOffset] = useState(0);
  // The map's height: on a small map the least needed buttons are left out.
  const [boxHeight, setBoxHeight] = useState(0);
  const followAt =
    followZoom + zoomOffset + (autoZoom ? speedZoom(fix?.speed ?? null) : 0);
  const rotates = view !== "north";
  // Following the vehicle, unless the map opens on something to frame.
  const [following, setFollowing] = useState(!fitTo?.length);
  // A new view (3D, direction up, north up) is shown at once: back to the
  // vehicle, in that view, even if the map had been moved by hand.
  const [lastView, setLastView] = useState(view);
  if (view !== lastView) {
    setLastView(view);
    setFollowing(true);
  }
  const longPress = useRef(onLongPress);
  const tap = useRef(onPress);
  const markerPress = useRef(onMarkerPress);
  const teamPress = useRef(onTeamPress);
  useEffect(() => {
    longPress.current = onLongPress;
    tap.current = onPress;
    markerPress.current = onMarkerPress;
    teamPress.current = onTeamPress;
  }, [onLongPress, onPress, onMarkerPress, onTeamPress]);

  // New points to show: stop following so the camera can frame them.
  const [lastFitTo, setLastFitTo] = useState(fitTo);
  if (fitTo !== lastFitTo) {
    setLastFitTo(fitTo);
    if (fitTo?.length) setFollowing(false);
  }
  const container = useRef<View>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [mapFailed, setMapFailed] = useState(false);
  // "Retry" on "Map couldn't load" makes the map again.
  const [mapAttempt, setMapAttempt] = useState(0);
  // The demo map only has borough outlines, which say nothing at street zoom.
  const zoom = DEMO_MODE ? 12 : followAt;
  // Which way the map is turned, for the compass button.
  const [bearing, setBearing] = useState(0);
  // A new style (day/night) empties the map's own layers: drawn again on this.
  const [styleVersion, setStyleVersion] = useState(0);
  // Opens where the vehicle is, so a new screen doesn't fly in from the middle of London.
  const startAt = useRef({ fix, zoom });
  const imagery = useImageryOffered();
  const lines = useTransportLines(transport);
  const looked = useMapStyle(MAP_STYLES[mapTheme], lookToDraw(mapLook, imagery), mapTheme, MAP_STYLES.day, houseNumbers, transport, lines, servicesOn ? services : null);
  const style = DEMO_MODE ? demoMapStyle : looked;
  const firstStyle = useRef(style);

  useEffect(() => {
    const at = startAt.current;
    const m = new maplibregl.Map({
      container: container.current as unknown as HTMLElement,
      style: firstStyle.current,
      center: at.fix ? [at.fix.lng, at.fix.lat] : region.defaultCentre,
      zoom: at.fix ? at.zoom : region.defaultZoom,
      // No box for a browser outside the area: this library fails on one the size of the world.
      maxBounds: outsideArea(at.fix) ? undefined : region.maxBounds,
      // Added below, folded to its ⓘ button.
      attributionControl: false,
    });
    // The map data's credit, which its licence requires, as a small ⓘ that
    // opens on a tap, bottom-left clear of Recentre. maplibre-gl opens a
    // compact credit at first; fold it straight away.
    m.addControl(new maplibregl.AttributionControl({ compact: true }), "bottom-left");
    const foldCredit = () =>
      m.getContainer().querySelector(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show");
    m.once("load", foldCredit);
    m.once("idle", foldCredit);
    if (!compact) m.addControl(new maplibregl.NavigationControl({ showZoom: false }), "top-right");
    m.on("rotate", () => setBearing(m.getBearing()));
    // Once per map, not on each style: they're kept through a change of
    // style, and adding them again made one tap open a place's card twice.
    m.on("click", "places-dot", (e) => {
      const f = e.features?.[0];
      if (f?.geometry.type === "Point") {
        markerPress.current?.(f.properties as MarkerProperties, f.geometry.coordinates as [number, number]);
      }
    });
    m.on("mouseenter", "places-dot", () => (m.getCanvas().style.cursor = "pointer"));
    m.on("mouseleave", "places-dot", () => (m.getCanvas().style.cursor = ""));
    // On the first style and on each change of style (day/night), which
    // keeps the camera where it is but drops what was added to the map.
    m.on("style.load", () => {
      m.addSource("places", { type: "geojson", data: EMPTY });
      m.addLayer({ id: "places-dot", type: "circle", source: "places", minzoom: MARKER_MIN_ZOOM, paint: MARKER_CIRCLE_PAINT });
      // The offline demo style has no glyphs to draw labels with.
      if (!DEMO_MODE) {
        m.addLayer({
          id: "places-label",
          type: "symbol",
          source: "places",
          minzoom: 16,
          layout: MARKER_LABEL_LAYOUT,
          paint: MARKER_LABEL_PAINT,
        });
      }
      m.addSource("routes", { type: "geojson", data: EMPTY });
      // A white edge, so the line stands out on the day map and the night one.
      m.addLayer({
        id: "route-casing",
        type: "line",
        source: "routes",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: ROUTE_CASING_PAINT,
      });
      m.addLayer({
        id: "route-solid",
        type: "line",
        source: "routes",
        filter: ["==", ["get", "dashed"], false],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: ROUTE_LINE_PAINT,
      });
      m.addLayer({
        id: "route-dashed",
        type: "line",
        source: "routes",
        filter: ["==", ["get", "dashed"], true],
        layout: { "line-join": "round" },
        paint: { "line-color": ["get", "color"], "line-width": 5, "line-dasharray": [1.5, 1] },
      });
      // House numbers close in, under the road names so a street name always wins the space.
      // With house numbers off (navigating) they're still added, hidden, for doorNumbers to show.
      if (buildingTaps && sourceOf(m, ROAD_NAME_SOURCE)) {
        m.addLayer({
          id: BUILDING_TAP_LAYER,
          type: "fill",
          source: ROAD_NAME_SOURCE,
          "source-layer": BUILDING_SOURCE_LAYER,
          minzoom: HOUSE_NUMBER_MIN_ZOOM,
          paint: BUILDING_TAP_PAINT,
        });
        m.addLayer({
          id: NUMBER_TAP_LAYER,
          type: "circle",
          source: ROAD_NAME_SOURCE,
          "source-layer": HOUSE_NUMBER_SOURCE_LAYER,
          minzoom: HOUSE_NUMBER_MIN_ZOOM,
          paint: NUMBER_TAP_PAINT,
        });
      }
      // Under the map's own numbers, so where there's one of each the map's wins.
      m.addSource(ADDED_DOOR_LAYER, { type: "geojson", data: EMPTY });
      if (!DEMO_MODE) {
        m.addLayer({
          id: ADDED_DOOR_LAYER,
          type: "symbol",
          source: ADDED_DOOR_LAYER,
          minzoom: HOUSE_NUMBER_MIN_ZOOM,
          layout: { ...addedDoorLayout, visibility: houseNumbers || doorsShown.current ? "visible" : "none" },
          paint: addedDoorPaint(theme.current),
        });
      }
      if (sourceOf(m, ROAD_NAME_SOURCE)) {
        m.addLayer({
          id: HOUSE_NUMBER_LAYER,
          type: "symbol",
          source: ROAD_NAME_SOURCE,
          "source-layer": HOUSE_NUMBER_SOURCE_LAYER,
          minzoom: HOUSE_NUMBER_MIN_ZOOM,
          layout: { ...houseNumberLayout, visibility: houseNumbers || doorsShown.current ? "visible" : "none" },
          paint: houseNumberPaint(theme.current),
        });
      }
      if (roadNames && sourceOf(m, ROAD_NAME_SOURCE)) {
        m.addLayer({
          id: "road-names-bright",
          type: "symbol",
          source: ROAD_NAME_SOURCE,
          "source-layer": ROAD_NAME_SOURCE_LAYER,
          minzoom: 14,
          layout: roadNameLayout,
          paint: roadNamePaint(theme.current),
        });
      }
      m.addSource("labels", { type: "geojson", data: EMPTY });
      if (!DEMO_MODE) {
        m.addLayer({
          id: "block-labels",
          type: "symbol",
          source: "labels",
          minzoom: BLOCK_LABEL_MIN_ZOOM,
          filter: BLOCK_LABEL_FILTER,
          layout: LABEL_LAYOUT,
          paint: labelPaint(theme.current),
        });
        // Above the blocks, so an estate's name is placed first and wins.
        m.addLayer({
          id: "estate-labels",
          type: "symbol",
          source: "labels",
          minzoom: ESTATE_LABEL_MIN_ZOOM,
          filter: ESTATE_LABEL_FILTER,
          layout: ESTATE_LABEL_LAYOUT,
          paint: labelPaint(theme.current),
        });
      }
      m.addSource("team", { type: "geojson", data: EMPTY });
      m.addLayer({ id: "team-search-edge", type: "line", source: "team", filter: SEARCH_EDGE_FILTER, paint: SEARCH_EDGE_PAINT });
      m.addLayer({
        id: "team-search-covered",
        type: "line",
        source: "team",
        filter: SEARCH_COVERED_FILTER,
        layout: SEARCH_COVERED_LAYOUT,
        paint: SEARCH_COVERED_PAINT,
      });
      m.addLayer({ id: "team-dot", type: "circle", source: "team", filter: TEAM_DOT_FILTER, paint: TEAM_CIRCLE_PAINT });
      m.addLayer({ id: "team-emer", type: "circle", source: "team", filter: EMER_FILTER, paint: emerPaint(true) });
      if (!DEMO_MODE) {
        m.addLayer({
          id: "team-label",
          type: "symbol",
          source: "team",
          filter: TEAM_LABEL_FILTER,
          layout: TEAM_LABEL_LAYOUT,
          paint: teamLabelPaint(theme.current),
        });
      }
      m.addSource("restrictions", { type: "geojson", data: EMPTY });
      m.addLayer({ id: "restriction-dot", type: "circle", source: "restrictions", paint: RESTRICTION_CIRCLE_PAINT });
      if (!DEMO_MODE) {
        m.addLayer({
          id: "restriction-label",
          type: "symbol",
          source: "restrictions",
          layout: RESTRICTION_LABEL_LAYOUT,
          paint: RESTRICTION_LABEL_PAINT,
        });
      }
      m.addSource("destination", { type: "geojson", data: EMPTY });
      m.addLayer({
        id: "destination-dot",
        type: "circle",
        source: "destination",
        paint: {
          "circle-radius": 9,
          "circle-color": colors.amber,
          "circle-stroke-color": colors.bg,
          "circle-stroke-width": 3,
        },
      });
      if (!DEMO_MODE) {
        m.addLayer({
          id: "destination-number",
          type: "symbol",
          source: "destination",
          layout: DESTINATION_NUMBER_LAYOUT,
          paint: DESTINATION_NUMBER_PAINT,
        });
      }
      m.addSource("me", { type: "geojson", data: EMPTY });
      m.addLayer({
        id: "me-halo",
        type: "circle",
        source: "me",
        paint: { "circle-radius": 16, "circle-color": colors.blue, "circle-opacity": 0.25 },
      });
      m.addLayer({
        id: "me-dot",
        type: "circle",
        source: "me",
        // With a direction of travel and an arrow to show it, the arrow replaces the dot.
        ...(vehicleArrow ? { filter: ["!", ["has", "course"]] } : {}),
        paint: {
          "circle-radius": 7,
          "circle-color": colors.blue,
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 2,
        },
      });
      if (vehicleArrow) {
        const arrow = new Image();
        arrow.onload = () => {
          if (!m.hasImage(VEHICLE_IMAGE)) m.addImage(VEHICLE_IMAGE, arrow);
          if (!hasLayer(m, "me-arrow")) {
            m.addLayer({ id: "me-arrow", type: "symbol", source: "me", filter: ["has", "course"], layout: ARROW_LAYOUT });
          }
        };
        arrow.src = Asset.fromModule(require("../../assets/images/vehicle-arrow.png")).uri;
      }
      if (DEMO_MODE) {
        // The offline demo style has no font glyphs, so names are HTML markers.
        for (const { name, lngLat } of demoBoroughLabels) {
          const el = document.createElement("div");
          el.textContent = name;
          Object.assign(el.style, {
            color: colors.muted,
            fontFamily: fonts.mono,
            fontSize: "10px",
            textTransform: "uppercase",
            letterSpacing: "0.04em",
            textAlign: "center",
            maxWidth: "90px",
            pointerEvents: "none",
          });
          new maplibregl.Marker({ element: el }).setLngLat(lngLat).addTo(m);
        }
      }
      setLoaded(true);
      setStyleVersion((v) => v + 1);
      setMapFailed(false);
    });
    // An error before the style has loaded means the map itself is unusable.
    m.on("error", () => {
      if (!m.isStyleLoaded()) setMapFailed(true);
    });
    m.on("dragstart", () => setFollowing(false));
    // Right-click stands in for a long press with a mouse.
    let longAt = 0;
    const pressAt = (e: maplibregl.MapMouseEvent) => {
      longAt = Date.now();
      longPress.current?.([e.lngLat.lng, e.lngLat.lat]);
    };
    // A tap on the map, not on a place marker (that has its own card) and not the end of a long press.
    m.on("click", (e) => {
      if (Date.now() - longAt < 800) return;
      if (hasLayer(m, "places-dot") && m.queryRenderedFeatures(e.point, { layers: ["places-dot"] }).length) return;
      // A police, fire or A&E badge: its card, with who runs it and custody.
      const badgeBox: [[number, number], [number, number]] = [
        [e.point.x - 12, e.point.y - 12],
        [e.point.x + 12, e.point.y + 12],
      ];
      const badge = hasLayer(m, SERVICES_BADGE_LAYER)
        ? m.queryRenderedFeatures(badgeBox, { layers: [SERVICES_BADGE_LAYER] })[0]
        : undefined;
      if (badge?.geometry.type === "Point" && badge.properties && markerPress.current) {
        markerPress.current(badge.properties as MarkerProperties, badge.geometry.coordinates as [number, number]);
        return;
      }
      // A colleague's dot (a finger's width around it) opens their card instead.
      const near: [[number, number], [number, number]] = [
        [e.point.x - 14, e.point.y - 14],
        [e.point.x + 14, e.point.y + 14],
      ];
      const mate = hasLayer(m, "team-dot") ? m.queryRenderedFeatures(near, { layers: ["team-dot"] })[0] : undefined;
      if (mate && typeof mate.properties?.id === "string" && teamPress.current) {
        teamPress.current(mate.properties.id);
        return;
      }
      const at: [number, number] = [e.lngLat.lng, e.lngLat.lat];
      const r = HOUSE_NUMBER_TAP_PX;
      const numbers = hasLayer(m, HOUSE_NUMBER_LAYER)
        ? m.queryRenderedFeatures(
            [
              [e.point.x - r, e.point.y - r],
              [e.point.x + r, e.point.y + r],
            ],
            { layers: [HOUSE_NUMBER_LAYER] },
          )
        : [];
      const around = (px: number, layer: string) =>
        hasLayer(m, layer)
          ? m.queryRenderedFeatures(
              [
                [e.point.x - px, e.point.y - px],
                [e.point.x + px, e.point.y + px],
              ],
              { layers: [layer] },
            )
          : [];
      const building = tappedBuilding(around(2, BUILDING_TAP_LAYER), around(BUILDING_TAP_PX, NUMBER_TAP_LAYER), at, around(2, HOUSE_NUMBER_LAYER).length > 0);
      tap.current?.(at, nearestHouseNumber(numbers, at), building);
    });
    m.on("contextmenu", pressAt);
    let pressTimer: ReturnType<typeof setTimeout> | undefined;
    let pressFrom: maplibregl.Point | undefined;
    m.on("touchstart", (e) => {
      if (e.originalEvent.touches.length !== 1) return;
      pressFrom = e.point;
      clearTimeout(pressTimer);
      pressTimer = setTimeout(() => pressAt(e as unknown as maplibregl.MapMouseEvent), 600);
    });
    // A thumb held still rolls a few pixels: only a real drag ends the hold (1 Jan 2027).
    m.on("touchmove", (e) => {
      if (e.originalEvent.touches.length !== 1 || !pressFrom || e.point.dist(pressFrom) > 10) clearTimeout(pressTimer);
    });
    for (const cancel of ["touchend", "touchcancel"] as const) {
      m.on(cancel, () => clearTimeout(pressTimer));
    }
    map.current = m;
    // The map's box can get its size after the map starts (Pursuit on its
    // side): redraw at the new size, or it stays a blank background.
    const box = container.current as unknown as HTMLElement | null;
    const sized = typeof ResizeObserver !== "undefined" && box ? new ResizeObserver(() => m.resize()) : null;
    if (sized && box) sized.observe(box);
    return () => {
      sized?.disconnect();
      m.remove();
      map.current = null;
      // A new map (different style or view) has to load before it's drawn on.
      setLoaded(false);
    };
    // Day/night, the view and the labels change the map in place (below):
    // making a new one would jump the camera back to the middle of London.
  }, [compact, roadNames, houseNumbers, vehicleArrow, buildingTaps, mapAttempt]);

  // Day or night: the new style, same camera.
  useEffect(() => {
    const m = map.current;
    if (!m || style === firstStyle.current) return;
    firstStyle.current = style;
    m.setStyle(style);
  }, [style]);

  // Turning by hand only in the north-up view; the others turn with the vehicle.
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    if (rotates) {
      m.dragRotate.disable();
      m.touchZoomRotate.disableRotation();
    } else {
      m.dragRotate.enable();
      m.touchZoomRotate.enableRotation();
    }
  }, [rotates, loaded]);

  // Each layer is sent to MapLibre only when its own data changes: sending
  // them all on every GPS fix made phones lag (4 Dec).
  const { routesData, destinationData, restrictionsData } = useMapData(routes, destination, destinationNumber, restrictions);
  const setSource = (id: string, data: GeoJSON.GeoJSON) => {
    const m = map.current;
    if (m && loaded) sourceOf<maplibregl.GeoJSONSource>(m, id)?.setData(data);
  };
  /* eslint-disable react-hooks/exhaustive-deps */
  useEffect(() => setSource("routes", routesData), [routesData, loaded, styleVersion]);
  useEffect(() => setSource("destination", destinationData), [destinationData, loaded, styleVersion]);
  useEffect(() => setSource("places", markers ?? EMPTY_COLLECTION), [markers, loaded, styleVersion]);
  useEffect(() => setSource("restrictions", restrictionsData), [restrictionsData, loaded, styleVersion]);
  // Only the block and estate labels near where the map is looking, worked out
  // again once it has moved a kilometre (labelsNear). Every label in the
  // region at once kept Safari too busy to draw the base map while driving
  // (field test, 12 Dec 2026: a blank map with only the route and block names).
  const [labelCentre, setLabelCentre] = useState<[number, number] | null>(null);
  useEffect(() => {
    const m = map.current;
    if (!m || !loaded) return;
    const moved = () => {
      const c = m.getCenter();
      const at: [number, number] = [c.lng, c.lat];
      setLabelCentre((was: [number, number] | null) => (!was || kmBetween(was, at) >= LABELS_MOVE_KM ? at : was));
    };
    moved();
    m.on("moveend", moved);
    return () => {
      m.off("moveend", moved);
    };
  }, [loaded]);
  useEffect(
    () => setSource("labels", labels && labelCentre ? labelsNear(labels, labelCentre) : EMPTY_COLLECTION),
    [labels, labelCentre, loaded, styleVersion],
  );
  const addedDoors = useAddedDoors().features;
  useEffect(() => setSource(ADDED_DOOR_LAYER, addedDoors), [addedDoors, loaded, styleVersion]);
  useEffect(() => setSource("team", team ?? EMPTY_COLLECTION), [team, loaded, styleVersion]);
  /* eslint-enable react-hooks/exhaustive-deps */

  // An EMER flashes red and white.
  const flash = useFlash(hasEmer(team));
  useEffect(() => {
    const m = map.current;
    if (!m || !loaded || !hasLayer(m, "team-emer")) return;
    try {
      for (const [k, v] of Object.entries(emerPaint(flash) ?? {})) m.setPaintProperty("team-emer", k as never, v as never);
    } catch {
      // The map is closing.
    }
  }, [flash, loaded, styleVersion]);

  // Door numbers on and off in place: remaking the map would lose the camera.
  useEffect(() => {
    doorsShown.current = doorNumbers;
    const m = map.current;
    if (!m || !loaded || houseNumbers || !hasLayer(m, HOUSE_NUMBER_LAYER)) return;
    try {
      for (const id of [HOUSE_NUMBER_LAYER, ADDED_DOOR_LAYER]) {
        if (hasLayer(m, id)) m.setLayoutProperty(id, "visibility", doorNumbers ? "visible" : "none");
      }
    } catch {
      // The map is closing.
    }
  }, [doorNumbers, houseNumbers, loaded, styleVersion]);

  // The credit's corner sits above a sheet over the bottom of the map.
  useEffect(() => {
    const corner = map.current?.getContainer().querySelector<HTMLElement>(".maplibregl-ctrl-bottom-left");
    if (corner) corner.style.bottom = `${overlayBottom}px`;
  }, [overlayBottom, loaded]);

  useEffect(() => {
    const m = map.current;
    if (!m || !loaded || !fitTo?.length) return;
    const [w, s, e, n] = boundsOf(fitTo);
    // Wait for the layout to settle (the route panel opening shrinks the map).
    const timer = setTimeout(() => {
      m.resize();
      m.fitBounds([[w, s], [e, n]], { padding: { ...FIT_PADDING, top: FIT_PADDING.top + overlayTop, bottom: FIT_PADDING.bottom + overlayBottom }, duration: 600 });
    }, FIT_DELAY_MS);
    return () => clearTimeout(timer);
  }, [fitTo, loaded, overlayTop, overlayBottom]);

  // Where the vehicle is drawn: on the route while navigating (snapTo), else the GPS fix.
  const target: Pose | null = snapTo ?? (fix ? { lng: fix.lng, lat: fix.lat, course: facing } : null);
  const outside = outsideArea(target);
  /** Recentre or Show London is up at the bottom, so the "couldn't load" note sits above it. */
  const buttonUp = following ? outside && !!buildingTaps : !!fix;
  // Before the glide's effects, which move the map to the phone.
  useEffect(() => {
    map.current?.setMaxBounds(outside ? null : region.maxBounds);
  }, [outside, loaded]);
  // Straight to the area the app covers, which is a long drag from anywhere else.
  const showArea = () => {
    setFollowing(false);
    cam.current.following = false;
    map.current?.jumpTo({ center: region.defaultCentre, zoom: region.defaultZoom, pitch: 0, bearing: 0 });
  };
  // The camera settings now, for the glide's frames.
  const cam = useRef({ following, zoom, view, lookAhead, rotates, overlayTop, overlayBottom });
  useEffect(() => {
    cam.current = { following, zoom, view, lookAhead, rotates, overlayTop, overlayBottom };
  });
  const paddingFor = (m: maplibregl.Map, c: typeof cam.current) => {
    // Navigating with the map turned: the vehicle sits low on the screen,
    // so most of what shows is the road ahead.
    const ahead = c.lookAhead && c.rotates ? Math.round(m.getContainer().clientHeight * LOOK_AHEAD) : 0;
    return { top: ahead + c.overlayTop / 2, bottom: c.overlayBottom / 2, left: 0, right: 0 };
  };
  // The vehicle glides from fix to fix, the map moving with it every frame, so
  // the arrow stays still on screen and the streets slide past (not a jump a second).
  const shown = useRef<Pose | null>(null);
  const glide = useRef<ReturnType<typeof glider> | null>(null);
  useEffect(() => {
    const m = map.current;
    if (!m || !loaded) return;
    const g = glider((p) => {
      shown.current = p;
      sourceOf(m, "me")?.setData(vehicleFeature(p.lng, p.lat, p.course));
      const c = cam.current;
      if (!c.following) return;
      // Zoom eases towards the speed's zoom a little each frame, rather than
      // stepping; the map's turn eases too, so a junction doesn't spin it.
      const z = m.getZoom();
      const want = cameraFor(c.view, p.course);
      m.jumpTo({
        center: [p.lng, p.lat],
        zoom: Math.abs(c.zoom - z) < 0.01 ? c.zoom : z + (c.zoom - z) * 0.08,
        pitch: want.pitch,
        bearing: c.view === "north" ? 0 : easeBearing(m.getBearing(), want.bearing),
        padding: paddingFor(m, c),
      });
    });
    glide.current = g;
    if (shown.current) g.to(shown.current);
    return () => g.stop();
  }, [loaded, styleVersion]);
  const tLng = target?.lng;
  const tLat = target?.lat;
  const tCourse = target?.course ?? null;
  useEffect(() => {
    if (tLng == null || tLat == null) return;
    glide.current?.to({ lng: tLng, lat: tLat, course: tCourse });
  }, [tLng, tLat, tCourse, loaded, styleVersion]);
  // A change of view, zoom or following with no new fix (the car stopped): move the camera there.
  useEffect(() => {
    const m = map.current;
    const p = shown.current;
    if (!m || !loaded || !p || !following) return;
    m.easeTo({
      center: [p.lng, p.lat],
      zoom,
      ...cameraFor(view, p.course),
      padding: paddingFor(m, cam.current),
      duration: 600,
    });
  }, [following, zoom, view, lookAhead, rotates, overlayTop, overlayBottom, loaded]);

  return (
    <View style={styles.container} onLayout={(e) => setBoxHeight(e.nativeEvent.layout.height)}>
      {/* flex rather than absoluteFill: maplibre-gl's CSS sets position: relative on this element. */}
      <View ref={container} style={styles.map} />
      {mapFailed && (
        // Low on the map, above what floats at the bottom: at the top it covered PLACES (30 Oct).
        <View style={[styles.failed, { bottom: 16 + overlayBottom + (buttonUp ? 52 : 0) }]} pointerEvents="box-none">
          <Text style={styles.failedTitle}>Map couldn’t load</Text>
          <Text style={styles.failedBody}>No connection to the map server. GPS is still running.</Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              setMapFailed(false);
              setMapAttempt((n) => n + 1);
            }}
            style={styles.retry}
          >
            <Text style={styles.retryText}>Retry</Text>
          </Pressable>
        </View>
      )}
      {!DEMO_MODE && (
        <MapButtons
          showView={viewControl}
          top={overlayTop + (compact ? 12 : 56)}
          room={boxHeight ? boxHeight - overlayTop - (compact ? 12 : 56) - 16 - overlayBottom : null}
          bearing={bearing}
          onWhereAmI={onWhereAmI}
          onNorth={() => map.current?.easeTo({ bearing: 0, pitch: 0, duration: 400 })}
          onZoom={zoomControl ? (step) => setZoomOffset((z) => Math.max(-3, Math.min(3, z + step))) : undefined}
        />
      )}
      {!following && fix && (
        <Pressable
          accessibilityRole="button"
          onPress={() => setFollowing(true)}
          style={({ pressed }) => [styles.recentre, { bottom: 16 + overlayBottom }, pressed && styles.pressed]}
        >
          <Text style={styles.recentreText}>Recentre</Text>
        </Pressable>
      )}
      {following && outside && buildingTaps && (
        <Pressable
          accessibilityRole="button"
          onPress={showArea}
          style={({ pressed }) => [styles.recentre, { bottom: 16 + overlayBottom }, pressed && styles.pressed]}
        >
          <Text style={styles.recentreText}>Show London</Text>
        </Pressable>
      )}
    </View>
  );
}

const baseStyles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg, overflow: "hidden" },
  map: { flex: 1 },
  recentre: {
    position: "absolute",
    // Left of the button column, so it never covers Where (PM, 28 Nov).
    right: 74,
    bottom: 16,
    backgroundColor: colors.amber,
    borderRadius: 8,
    paddingVertical: 10,
    paddingHorizontal: 16,
  },
  pressed: { opacity: 0.8 },
  retry: {
    alignSelf: "flex-start",
    marginTop: 8,
    minHeight: 44,
    paddingHorizontal: 18,
    borderRadius: 10,
    backgroundColor: "#ffb627",
    justifyContent: "center",
  },
  retryText: { color: "#1a1200", fontSize: 16, fontWeight: "700" },
  failed: {
    position: "absolute",
    left: 16,
    right: 72,
    backgroundColor: colors.panel,
    borderColor: colors.amber,
    borderWidth: 1,
    borderRadius: 10,
    padding: 14,
    gap: 4,
  },
  failedTitle: { color: colors.amber, fontFamily: fonts.displaySemiBold, fontSize: 20 },
  failedBody: { color: colors.muted, fontFamily: fonts.body, fontSize: 14 },
  recentreText: {
    color: "#1a1200",
    fontFamily: fonts.displayBold,
    fontSize: 16,
    letterSpacing: 1,
    textTransform: "uppercase",
  },
});
