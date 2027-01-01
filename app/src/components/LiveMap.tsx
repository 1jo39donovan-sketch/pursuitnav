import {
  Camera,
  GeoJSONSource,
  Images,
  Layer,
  Map,
  type CameraRef,
  type MapRef,
  type LngLat,
} from "@maplibre/maplibre-react-native";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { MAP_STYLES, region } from "../config";
import { useImageryOffered } from "./imagery";
import { useTransportLines } from "./transportLines";
import { SERVICES_BADGE_LAYER } from "./mapServices";
import { useSearch } from "../search/SearchProvider";
import { lookToDraw, useMapStyle } from "./mapLooks";
import { useOfflineMap } from "../offline/OfflineMapProvider";
import { useLocation } from "../location/LocationProvider";
import { useSession } from "../session/SessionProvider";
import { hasEmer, useFlash } from "./useFlash";
import { useMapData } from "./useMapData";
import { useAddedDoors } from "../doors/addedDoors";
import { tappedBuilding } from "../doors/doors";
import { colors, fonts } from "../theme";
import {
  ARROW_LAYOUT,
  ADDED_DOOR_LAYER,
  addedDoorLayout,
  addedDoorPaint,
  boundsOf,
  BUILDING_SOURCE_LAYER,
  BUILDING_TAP_LAYER,
  BUILDING_TAP_PAINT,
  BUILDING_TAP_PX,
  NUMBER_TAP_LAYER,
  NUMBER_TAP_PAINT,
  cameraFor,
  LABEL_LAYOUT,
  labelsNear,
  mapBounds,
  outsideArea,
  kmBetween,
  LABELS_MOVE_KM,
  labelPaint,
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
  ROUTE_CASING_PAINT,
  ROUTE_LINE_PAINT,
  MARKER_CIRCLE_PAINT,
  MARKER_MIN_ZOOM,
  MARKER_LABEL_LAYOUT,
  MARKER_LABEL_PAINT,
  DESTINATION_NUMBER_LAYOUT,
  DESTINATION_NUMBER_PAINT,
  RESTRICTION_CIRCLE_PAINT,
  RESTRICTION_LABEL_LAYOUT,
  RESTRICTION_LABEL_PAINT,
  type LiveMapProps,
  type MarkerProperties,
  VEHICLE_IMAGE,
  vehicleFeature,
} from "./mapShared";
import { useGlide } from "./glide";
import { MapButtons } from "./MapButtons";
import { useThemed } from "../textSize";

/**
 * Map (night or day style) that follows the phone's GPS position. Panning the map stops
 * following; the Recentre button picks it back up.
 */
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
  // An EMER flashes red and white.
  const flash = useFlash(hasEmer(team));
  // Rebuilt only when what they show changes, not on every GPS fix (4 Dec).
  const { routesData, destinationData, restrictionsData } = useMapData(routes, destination, destinationNumber, restrictions);
  const { services } = useSearch();
  const addedDoors = useAddedDoors().features;
  // The map kept on the phone, once downloaded: draws with no signal.
  const offlineStyles = useOfflineMap().styles;
  const imagery = useImageryOffered();
  const lines = useTransportLines(transport);
  const mapStyle = useMapStyle(
    offlineStyles?.[mapTheme] ?? MAP_STYLES[mapTheme],
    lookToDraw(mapLook, imagery),
    mapTheme,
    offlineStyles?.day ?? MAP_STYLES.day,
    houseNumbers,
    transport,
    lines,
    servicesOn ? services : null,
  );
  const view = viewProp ?? (headingUp ? "heading" : "north");
  // The +/− buttons nudge the following zoom; auto-zoom adds the speed's.
  const [zoomOffset, setZoomOffset] = useState(0);
  const followAt =
    followZoom + zoomOffset + (autoZoom ? speedZoom(fix?.speed ?? null) : 0);
  // Following the vehicle, unless the map opens on something to frame.
  const [following, setFollowing] = useState(!fitTo?.length);
  // A new view (3D, direction up, north up) is shown at once: back to the
  // vehicle, in that view, even if the map had been moved by hand.
  const [lastView, setLastView] = useState(view);
  if (view !== lastView) {
    setLastView(view);
    setFollowing(true);
  }
  const camera = useRef<CameraRef>(null);
  // When a place marker was last tapped, so the map's own tap under it is let go.
  const markerPressedAt = useRef(0);
  const mapRef = useRef<MapRef>(null);

  // New points to show: stop following so the camera can frame them.
  const [lastFitTo, setLastFitTo] = useState(fitTo);
  if (fitTo !== lastFitTo) {
    setLastFitTo(fitTo);
    if (fitTo?.length) setFollowing(false);
  }
  // Bumped each time the map's style finishes loading: a fit asked for before
  // then is lost (a pursuit record opened straight away showed all of London).
  const [styleLoads, setStyleLoads] = useState(0);
  useEffect(() => {
    if (!fitTo?.length) return;
    // Wait for the layout to settle (the route panel opening shrinks the map).
    const timer = setTimeout(
      () => camera.current?.fitBounds(boundsOf(fitTo), { padding: { ...FIT_PADDING, top: FIT_PADDING.top + overlayTop, bottom: FIT_PADDING.bottom + overlayBottom }, duration: 600 }),
      FIT_DELAY_MS,
    );
    return () => clearTimeout(timer);
  }, [fitTo, overlayTop, overlayBottom, styleLoads]);
  const [mapFailed, setMapFailed] = useState(false);
  // Only the block and estate labels near where the map is looking (labelsNear).
  const [labelCentre, setLabelCentre] = useState<LngLat | null>(null);
  // Until the map reports where it is, the officer's position.
  if (!labelCentre && fix) setLabelCentre([fix.lng, fix.lat]);
  const nearLabels = useMemo(
    () => (labels && labelCentre ? labelsNear(labels, labelCentre) : EMPTY_COLLECTION),
    [labels, labelCentre],
  );

  // Where the vehicle is drawn: on the route while navigating (snapTo), else the
  // GPS fix; gliding from one to the next rather than jumping once a second.
  const pose = useGlide(snapTo ?? (fix ? { lng: fix.lng, lat: fix.lat, course: facing } : null));
  const position: LngLat | null = pose ? [pose.lng, pose.lat] : null;

  const outside = outsideArea(pose);
  /** Recentre or Show London is up at the bottom, so the "couldn't load" note sits above it. */
  const buttonUp = following ? outside && !!buildingTaps : !!position;
  // Straight to the area the app covers, which is a long drag from anywhere else.
  const showArea = () => {
    setFollowing(false);
    // Once the map has let go of the phone's position.
    setTimeout(() => {
      const flat = { zoom: region.defaultZoom, pitch: 0, bearing: 0, duration: 0 };
      // Flat and zoomed out first: an iPhone works out a new centre through the
      // view it has, and from a tilted one a place past the horizon comes out wrong.
      void camera.current?.setStop(flat);
      void camera.current?.setStop({ ...flat, center: region.defaultCentre });
    }, 200);
  };

  const lng = pose?.lng;
  const lat = pose?.lat;
  const course = pose?.course ?? null;
  const puck = useMemo<GeoJSON.Feature | null>(
    () => (lng != null && lat != null ? vehicleFeature(lng, lat, course) : null),
    [lng, lat, course],
  );

  // Which way the map is turned, for the compass button; and its height, for looking ahead.
  const [bearing, setBearing] = useState(0);
  const [height, setHeight] = useState(0);
  const ahead = lookAhead && view !== "north" ? Math.round(height * LOOK_AHEAD) : 0;
  const followCamera =
    following && position
      ? {
          center: position,
          zoom: followAt,
          ...cameraFor(view, course),
          // Navigating with the map turned: the vehicle sits low, showing the road ahead.
          padding: { top: ahead + overlayTop / 2, bottom: overlayBottom / 2, left: 0, right: 0 },
          // Short, even steps that follow the gliding vehicle frame by frame.
          duration: 120,
          easing: "linear" as const,
        }
      : {};

  return (
    <View style={styles.container} onLayout={(e) => setHeight(e.nativeEvent.layout.height)}>
      <Map
        ref={mapRef}
        style={StyleSheet.absoluteFill}
        mapStyle={mapStyle}
        logo={false}
        compass={!compact}
        attribution
        attributionPosition={{ bottom: 8 + overlayBottom, left: 8 }}
        touchRotate={view === "north"}
        onDidFailLoadingMap={() => setMapFailed(true)}
        onDidFinishLoadingStyle={() => {
          setMapFailed(false);
          setStyleLoads((n) => n + 1);
        }}
        onLongPress={(e) => onLongPress?.(e.nativeEvent.lngLat)}
        onPress={(e) => {
          // A tap on a place marker has its own card: wait a moment to see if it was one.
          const at = e.nativeEvent.lngLat;
          const tappedAt = Date.now();
          const { point } = e.nativeEvent;
          const r = HOUSE_NUMBER_TAP_PX;
          setTimeout(async () => {
            if (markerPressedAt.current >= tappedAt - 50) return;
            // A police, fire or A&E badge (drawn in the style): its card, with who runs it and custody.
            const badge = await mapRef.current
              ?.queryRenderedFeatures(
                [
                  [point[0] - 14, point[1] - 14],
                  [point[0] + 14, point[1] + 14],
                ],
                { layers: [SERVICES_BADGE_LAYER] },
              )
              .then((fs) => fs[0])
              .catch(() => undefined);
            if (badge?.geometry.type === "Point" && badge.properties && onMarkerPress) {
              onMarkerPress(badge.properties as MarkerProperties, badge.geometry.coordinates as LngLat);
              return;
            }
            if (!onPress) return;
            // The house number drawn nearest the tap: the one the crew can see they tapped.
            const around = async (px: number, layer: string) =>
              (await mapRef.current
                ?.queryRenderedFeatures(
                  [
                    [point[0] - px, point[1] - px],
                    [point[0] + px, point[1] + px],
                  ],
                  { layers: [layer] },
                )
                .catch(() => [])) ?? [];
            const building = buildingTaps
              ? tappedBuilding(await around(2, BUILDING_TAP_LAYER), await around(BUILDING_TAP_PX, NUMBER_TAP_LAYER), [at[0], at[1]], (await around(2, HOUSE_NUMBER_LAYER)).length > 0)
              : null;
            void (mapRef.current
              ?.queryRenderedFeatures(
                [
                  [point[0] - r, point[1] - r],
                  [point[0] + r, point[1] + r],
                ],
                {
                  layers: [HOUSE_NUMBER_LAYER],
                },
              )
              .then((fs) => nearestHouseNumber(fs, at))
              .catch(() => null) ?? Promise.resolve(null)
            ).then((n) => onPress(at, n, building));
          }, 120);
        }}
        onRegionWillChange={(e) => {
          if (e.nativeEvent.userInteraction) setFollowing(false);
        }}
        onRegionIsChanging={(e) => setBearing(e.nativeEvent.bearing)}
        onRegionDidChange={(e) => {
          setBearing(e.nativeEvent.bearing);
          const c = e.nativeEvent.center as unknown as LngLat | undefined;
          if (c && (!labelCentre || kmBetween(labelCentre, c) >= LABELS_MOVE_KM)) setLabelCentre([c[0], c[1]]);
        }}
      >
        <Camera
          ref={camera}
          initialViewState={{ center: region.defaultCentre, zoom: region.defaultZoom }}
          maxBounds={mapBounds(outside)}
          {...followCamera}
        />
        <GeoJSONSource
          id="places"
          data={markers ?? EMPTY_COLLECTION}
          hitbox={{ top: 12, right: 12, bottom: 12, left: 12 }}
          onPress={(e) => {
            markerPressedAt.current = Date.now();
            const f = e.nativeEvent.features[0];
            if (f?.geometry.type === "Point" && f.properties) {
              onMarkerPress?.(f.properties as MarkerProperties, f.geometry.coordinates as LngLat);
            }
          }}
        >
          <Layer type="circle" id="places-dot" minzoom={MARKER_MIN_ZOOM} paint={MARKER_CIRCLE_PAINT} />
          <Layer
            type="symbol"
            id="places-label"
            minzoom={16}
            layout={MARKER_LABEL_LAYOUT}
            paint={MARKER_LABEL_PAINT}
          />
        </GeoJSONSource>
        <GeoJSONSource id="routes" data={routesData}>
          {/* A white edge, so the line stands out on the day map and the night one. */}
          <Layer
            type="line"
            id="route-casing"
            layout={{ "line-cap": "round", "line-join": "round" }}
            paint={ROUTE_CASING_PAINT}
          />
          <Layer
            type="line"
            id="route-solid"
            filter={["==", ["get", "dashed"], false]}
            layout={{ "line-cap": "round", "line-join": "round" }}
            paint={ROUTE_LINE_PAINT}
          />
          <Layer
            type="line"
            id="route-dashed"
            filter={["==", ["get", "dashed"], true]}
            layout={{ "line-join": "round" }}
            paint={{ "line-color": ["get", "color"], "line-width": 5, "line-dasharray": [1.5, 1] }}
          />
        </GeoJSONSource>
        {buildingTaps && (
          <Layer
            type="fill"
            id={BUILDING_TAP_LAYER}
            source={ROAD_NAME_SOURCE}
            source-layer={BUILDING_SOURCE_LAYER}
            minzoom={HOUSE_NUMBER_MIN_ZOOM}
            paint={BUILDING_TAP_PAINT}
          />
        )}
        {buildingTaps && (
          <Layer
            type="circle"
            id={NUMBER_TAP_LAYER}
            source={ROAD_NAME_SOURCE}
            source-layer={HOUSE_NUMBER_SOURCE_LAYER}
            minzoom={HOUSE_NUMBER_MIN_ZOOM}
            paint={NUMBER_TAP_PAINT}
          />
        )}
        {/* Under the map's own numbers, so where there's one of each the map's wins. */}
        {(houseNumbers || doorNumbers) && (
          <GeoJSONSource id={ADDED_DOOR_LAYER} data={addedDoors}>
            <Layer
              type="symbol"
              id={ADDED_DOOR_LAYER}
              minzoom={HOUSE_NUMBER_MIN_ZOOM}
              layout={addedDoorLayout}
              paint={addedDoorPaint(mapTheme)}
            />
          </GeoJSONSource>
        )}
        {/* Under the road names, so a street name always wins the space. */}
        {(houseNumbers || doorNumbers) && (
          <Layer
            type="symbol"
            id={HOUSE_NUMBER_LAYER}
            source={ROAD_NAME_SOURCE}
            source-layer={HOUSE_NUMBER_SOURCE_LAYER}
            minzoom={HOUSE_NUMBER_MIN_ZOOM}
            layout={houseNumberLayout}
            paint={houseNumberPaint(mapTheme)}
          />
        )}
        {roadNames && (
          <Layer
            type="symbol"
            id="road-names-bright"
            source={ROAD_NAME_SOURCE}
            source-layer={ROAD_NAME_SOURCE_LAYER}
            minzoom={14}
            layout={roadNameLayout}
            paint={roadNamePaint(mapTheme)}
          />
        )}
        <GeoJSONSource id="labels" data={nearLabels}>
          <Layer
            type="symbol"
            id="block-labels"
            minzoom={BLOCK_LABEL_MIN_ZOOM}
            filter={BLOCK_LABEL_FILTER}
            layout={LABEL_LAYOUT}
            paint={labelPaint(mapTheme)}
          />
          {/* Above the blocks, so an estate's name is placed first and wins. */}
          <Layer
            type="symbol"
            id="estate-labels"
            minzoom={ESTATE_LABEL_MIN_ZOOM}
            filter={ESTATE_LABEL_FILTER}
            layout={ESTATE_LABEL_LAYOUT}
            paint={labelPaint(mapTheme)}
          />
        </GeoJSONSource>
        <GeoJSONSource
          id="team"
          data={team ?? EMPTY_COLLECTION}
          hitbox={{ top: 16, right: 16, bottom: 16, left: 16 }}
          onPress={(e) => {
            const id = e.nativeEvent.features[0]?.properties?.id;
            if (typeof id !== "string" || !onTeamPress) return;
            markerPressedAt.current = Date.now();
            onTeamPress(id);
          }}
        >
          <Layer type="line" id="team-search-edge" filter={SEARCH_EDGE_FILTER} paint={SEARCH_EDGE_PAINT} />
          <Layer
            type="line"
            id="team-search-covered"
            filter={SEARCH_COVERED_FILTER}
            layout={SEARCH_COVERED_LAYOUT}
            paint={SEARCH_COVERED_PAINT}
          />
          <Layer type="circle" id="team-dot" filter={TEAM_DOT_FILTER} paint={TEAM_CIRCLE_PAINT} />
          <Layer type="circle" id="team-emer" filter={EMER_FILTER} paint={emerPaint(flash)} />
          <Layer
            type="symbol"
            id="team-label"
            filter={TEAM_LABEL_FILTER}
            layout={TEAM_LABEL_LAYOUT}
            paint={teamLabelPaint(mapTheme)}
          />
        </GeoJSONSource>
        <GeoJSONSource id="restrictions" data={restrictionsData}>
          <Layer type="circle" id="restriction-dot" paint={RESTRICTION_CIRCLE_PAINT} />
          <Layer
            type="symbol"
            id="restriction-label"
            layout={RESTRICTION_LABEL_LAYOUT}
            paint={RESTRICTION_LABEL_PAINT}
          />
        </GeoJSONSource>
        <GeoJSONSource id="destination" data={destinationData}>
          <Layer
            type="circle"
            id="destination-dot"
            paint={{
              "circle-radius": 9,
              "circle-color": colors.amber,
              "circle-stroke-color": colors.bg,
              "circle-stroke-width": 3,
            }}
          />
          <Layer type="symbol" id="destination-number" layout={DESTINATION_NUMBER_LAYOUT} paint={DESTINATION_NUMBER_PAINT} />
        </GeoJSONSource>
        {puck && (
          <GeoJSONSource id="me" data={puck}>
            <Layer
              type="circle"
              id="me-halo"
              paint={{ "circle-radius": 16, "circle-color": colors.blue, "circle-opacity": 0.25 }}
            />
            <Layer
              type="circle"
              id="me-dot"
              // With a direction of travel and an arrow to show it, the arrow replaces the dot.
              {...(vehicleArrow ? { filter: ["!", ["has", "course"]] as const } : {})}
              paint={{
                "circle-radius": 7,
                "circle-color": colors.blue,
                "circle-stroke-color": "#ffffff",
                "circle-stroke-width": 2,
              }}
            />
            {vehicleArrow && <Layer type="symbol" id="me-arrow" filter={["has", "course"]} layout={ARROW_LAYOUT} />}
          </GeoJSONSource>
        )}
        {vehicleArrow && <Images images={{ [VEHICLE_IMAGE]: require("../../assets/images/vehicle-arrow.png") }} />}
      </Map>

      {mapFailed && (
        // Low on the map, above what floats at the bottom: at the top it covered PLACES (30 Oct).
        <View style={[styles.failed, { bottom: 16 + overlayBottom + (buttonUp ? 52 : 0) }]} pointerEvents="none">
          <Text style={styles.failedTitle}>Map couldn’t load</Text>
          <Text style={styles.failedBody}>No connection to the map server. GPS is still running.</Text>
        </View>
      )}
      <MapButtons
        showView={viewControl}
        top={overlayTop + (compact ? 12 : 56)}
        room={height ? height - overlayTop - (compact ? 12 : 56) - 16 - overlayBottom : null}
        bearing={bearing}
        onWhereAmI={onWhereAmI}
        onNorth={() => void camera.current?.setStop({ bearing: 0, pitch: 0, duration: 400 })}
        onZoom={zoomControl ? (step) => setZoomOffset((z) => Math.max(-3, Math.min(3, z + step))) : undefined}
      />
      {!following && position && (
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
