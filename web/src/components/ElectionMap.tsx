import { useEffect, useMemo, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { FeatureCollection } from 'geojson';
import { ArrowLeft, ChevronRight, Compass, Layers, RotateCcw } from 'lucide-react';
import type {
  DrillLevel,
  ElectionUnitSummary,
  ExtrusionMetric,
  ViewKey,
} from '../types/election';
import {
  formatNumber,
  formatPct,
  getPartyColor,
  getPartyShort,
  getUnitFillColor,
  PARTY_COLORS,
  QUICK_JUMPS,
} from '../utils/colors';
import {
  buildLabelPoints,
  computeSmartBbox,
  loadCounty,
  loadTown,
  loadTownsGeo,
  loadVillagesGeo,
} from '../utils/dataLoader';

const WORKER_URL =
  typeof window !== 'undefined'
    ? new URL('maplibre-gl-worker.mjs', window.location.href).href
    : './maplibre-gl-worker.mjs';
maplibregl.setWorkerUrl(WORKER_URL);

interface ElectionMapProps {
  level: DrillLevel;
  viewKey: ViewKey;
  darkMode: boolean;
  is3D: boolean;
  extrusionMetric: ExtrusionMetric;
  onExtrusionMetricChange: (m: ExtrusionMetric) => void;
  contextGeo: FeatureCollection | null;
  activeGeo: FeatureCollection | null;
  unitMap: Record<string, ElectionUnitSummary>;
  selectedCounty: { id: string; name: string } | null;
  selectedTown: { id: string; name: string } | null;
  selectedVillage: { id: string; name: string } | null;
  highlightedMemberIds: string[];
  onSelectCounty: (id: string, name: string) => void;
  onSelectTown: (id: string, name: string) => void;
  onSelectVillage: (id: string, name: string) => void;
  onResetToNational: () => void;
  onBackToCounty: () => void;
  onBackToTown: () => void;
  onStepBack: () => void;
}

interface TooltipData {
  id: string;
  name: string;
  unit?: ElectionUnitSummary;
  isContextCounty?: boolean;
}

const TAIWAN_CENTER: [number, number] = [120.95, 23.65];
const TAIWAN_ZOOM = 6.7;

export function ElectionMap({
  level,
  viewKey,
  darkMode,
  is3D,
  extrusionMetric,
  onExtrusionMetricChange,
  contextGeo,
  activeGeo,
  unitMap,
  selectedCounty,
  selectedTown,
  selectedVillage,
  highlightedMemberIds,
  onSelectCounty,
  onSelectTown,
  onSelectVillage,
  onResetToNational,
  onBackToCounty,
  onBackToTown,
  onStepBack,
}: ElectionMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const tooltipElRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const hoveredIdRef = useRef<string | number | null>(null);
  const hoveredFidRef = useRef<string | null>(null);
  const prefetchTimerRef = useRef<number | null>(null);
  const baseZoomRef = useRef<number>(TAIWAN_ZOOM);
  const animatingUntilRef = useRef<number>(0);
  const lastMousePointRef = useRef<maplibregl.Point | null>(null);
  const lastTransitionByWheelRef = useRef<boolean>(false);
  const [tooltipData, setTooltipData] = useState<TooltipData | null>(null);
  const [mapReady, setMapReady] = useState(false);

  // Keep latest callbacks/props in refs for MapLibre event listeners
  const propsRef = useRef({
    level,
    viewKey,
    unitMap,
    selectedCounty,
    selectedVillage,
    onSelectCounty,
    onSelectTown,
    onSelectVillage,
    onStepBack,
  });
  propsRef.current = {
    level,
    viewKey,
    unitMap,
    selectedCounty,
    selectedVillage,
    onSelectCounty,
    onSelectTown,
    onSelectVillage,
    onStepBack,
  };

  const isReferendum = viewKey === 'referendum';

  // GeoJSON enrichment: NEVER depends on is3D, selectedVillage, or highlightedMemberIds!
  const enrichedActiveGeo = useMemo<FeatureCollection>(() => {
    if (!activeGeo) return { type: 'FeatureCollection', features: [] };

    const vals = Object.values(unitMap).map((u) =>
      extrusionMetric === 'margin' ? u.margin || 0 : u.valid || 0
    );
    const maxVal = Math.max(1, ...vals);
    const maxHeight = level === 'national' ? 52000 : level === 'county' ? 9500 : 1800;

    return {
      type: 'FeatureCollection',
      features: activeGeo.features.map((f, idx) => {
        const fid = String(f.properties?.id ?? '');
        const fname = String(f.properties?.name ?? '');
        const u = unitMap[fid];
        const fillColor = getUnitFillColor(u, isReferendum, darkMode);
        const rawVal = u ? (extrusionMetric === 'margin' ? u.margin || 0 : u.valid || 0) : 0;
        const height = rawVal > 0 ? Math.round(Math.pow(rawVal / maxVal, 0.72) * maxHeight) : 0;

        return {
          ...f,
          id: idx + 1,
          properties: {
            id: fid,
            name: fname,
            fillColor,
            height,
          },
        };
      }),
    };
  }, [activeGeo, unitMap, isReferendum, darkMode, extrusionMetric, level]);

  // Precompute clean single-point label positions for active regions
  const labelPointsGeo = useMemo<FeatureCollection>(() => {
    if (!activeGeo) return { type: 'FeatureCollection', features: [] };
    return buildLabelPoints(activeGeo);
  }, [activeGeo]);

  // Initialize MapLibre once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: {
        version: 8,
        glyphs: 'https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf',
        sources: {},
        layers: [
          {
            id: 'background',
            type: 'background',
            paint: {
              'background-color': darkMode ? '#0E141C' : '#EBF1F5',
              'background-color-transition': { duration: 280 },
            },
          },
        ],
      },
      localIdeographFontFamily: "'Noto Sans TC', 'PingFang TC', 'Microsoft JhengHei', sans-serif",
      center: TAIWAN_CENTER,
      zoom: TAIWAN_ZOOM,
      minZoom: 5.5,
      maxZoom: 15.5,
      pitch: 0,
      bearing: 0,
      attributionControl: false,
    });

    map.addControl(
      new maplibregl.NavigationControl({ showCompass: true, visualizePitch: true }),
      'top-right'
    );

    map.on('load', () => {
      map.addSource('context-geo', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });

      map.addSource('active-geo', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });

      map.addSource('active-labels-src', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });

      // Muted background Taiwan landmass context when drilled down (clickable to jump to neighbor county!)
      map.addLayer({
        id: 'context-fill',
        type: 'fill',
        source: 'context-geo',
        paint: {
          'fill-color': darkMode ? '#1A222C' : '#E3DFD7',
          'fill-opacity': 0.58,
        },
      });

      map.addLayer({
        id: 'context-line',
        type: 'line',
        source: 'context-geo',
        paint: {
          'line-color': darkMode ? '#293442' : '#CFC9BE',
          'line-width': 0.85,
        },
      });

      // 2D choropleth fill layer
      map.addLayer({
        id: 'active-fill',
        type: 'fill',
        source: 'active-geo',
        paint: {
          'fill-color': ['get', 'fillColor'],
          'fill-color-transition': { duration: 280 },
          'fill-opacity': [
            'case',
            ['boolean', ['feature-state', 'hover'], false],
            0.97,
            0.86,
          ],
        },
      });

      // 2.5D/3D extrusion layer
      map.addLayer({
        id: 'active-extrusion',
        type: 'fill-extrusion',
        source: 'active-geo',
        layout: {
          visibility: 'none',
        },
        paint: {
          'fill-extrusion-color': ['get', 'fillColor'],
          'fill-extrusion-color-transition': { duration: 280 },
          'fill-extrusion-height': ['get', 'height'],
          'fill-extrusion-height-transition': { duration: 380 },
          'fill-extrusion-base': 0,
          'fill-extrusion-opacity': 0.92,
        },
      });

      // Base border lines
      map.addLayer({
        id: 'active-line',
        type: 'line',
        source: 'active-geo',
        paint: {
          'line-color': darkMode ? '#11161D' : '#FFFFFF',
          'line-width': [
            'case',
            ['boolean', ['feature-state', 'hover'], false],
            2.4,
            1.0,
          ],
          'line-opacity': 0.9,
        },
      });

      // Dynamic filter-based highlight layer (0ms, no setData!)
      map.addLayer({
        id: 'active-highlight',
        type: 'line',
        source: 'active-geo',
        filter: ['in', ['get', 'id'], ['literal', []]],
        paint: {
          'line-color': darkMode ? '#FBBF24' : '#1C1B19',
          'line-width': 3.0,
        },
      });

      // On-map region name labels (native CJK canvas rendering + auto collision avoidance!)
      map.addLayer({
        id: 'active-labels',
        type: 'symbol',
        source: 'active-labels-src',
        layout: {
          'text-field': ['get', 'name'],
          'text-font': ['Open Sans Regular'],
          'text-size': 12,
          'text-anchor': 'center',
          'text-padding': 4,
          'text-allow-overlap': false,
        },
        paint: {
          'text-color': darkMode ? '#F3F5F8' : '#1C1B19',
          'text-halo-color': darkMode ? 'rgba(14, 20, 28, 0.88)' : 'rgba(255, 255, 255, 0.92)',
          'text-halo-width': 1.8,
        },
      });

      const interactiveLayers = ['active-fill', 'active-extrusion'];

      const positionTooltip = (x: number, y: number) => {
        const el = tooltipElRef.current;
        if (!el || !containerRef.current) return;
        const maxW = containerRef.current.clientWidth - 236;
        const tx = Math.max(10, Math.min(x + 16, maxW));
        const ty = Math.max(12, y - 12);
        el.style.transform = `translate3d(${tx}px, ${ty}px, 0)`;
      };

      const schedulePrefetch = (fid: string) => {
        if (prefetchTimerRef.current !== null) {
          window.clearTimeout(prefetchTimerRef.current);
        }
        prefetchTimerRef.current = window.setTimeout(() => {
          const { level: curLevel, viewKey: vk } = propsRef.current;
          if (curLevel === 'national') {
            void loadTownsGeo(fid).catch(() => {});
            void loadCounty(vk, fid).catch(() => {});
          } else if (curLevel === 'county') {
            void loadVillagesGeo(fid).catch(() => {});
            void loadTown(vk, fid).catch(() => {});
          }
        }, 70);
      };

      const handleMove = (e: maplibregl.MapLayerMouseEvent) => {
        const feat = e.features?.[0];
        if (!feat) return;
        map.getCanvas().style.cursor = 'pointer';
        if (hoveredIdRef.current !== null && hoveredIdRef.current !== feat.id) {
          map.setFeatureState({ source: 'active-geo', id: hoveredIdRef.current }, { hover: false });
        }
        if (feat.id !== undefined) {
          hoveredIdRef.current = feat.id;
          map.setFeatureState({ source: 'active-geo', id: feat.id }, { hover: true });
        }
        const fid = String(feat.properties?.id ?? '');
        const fname = String(feat.properties?.name ?? '');

        positionTooltip(e.point.x, e.point.y);

        if (hoveredFidRef.current !== fid) {
          hoveredFidRef.current = fid;
          setTooltipData({
            id: fid,
            name: fname,
            unit: propsRef.current.unitMap[fid],
            isContextCounty: false,
          });
          schedulePrefetch(fid);
          requestAnimationFrame(() => positionTooltip(e.point.x, e.point.y));
        }
      };

      const handleLeave = () => {
        if (prefetchTimerRef.current !== null) {
          window.clearTimeout(prefetchTimerRef.current);
          prefetchTimerRef.current = null;
        }
        if (hoveredIdRef.current !== null) {
          map.setFeatureState({ source: 'active-geo', id: hoveredIdRef.current }, { hover: false });
          hoveredIdRef.current = null;
        }
        if (hoveredFidRef.current !== null) {
          hoveredFidRef.current = null;
          setTooltipData(null);
        }
        map.getCanvas().style.cursor = propsRef.current.level !== 'national' ? 'zoom-out' : '';
      };

      // Hover over muted neighbor county -> show quick jump tooltip + prefetch it!
      const handleContextMove = (e: maplibregl.MapLayerMouseEvent) => {
        // Ignore if cursor is actually on top of an active polygon
        const activeHits = map.queryRenderedFeatures(e.point, {
          layers: interactiveLayers.filter((id) => map.getLayoutProperty(id, 'visibility') !== 'none'),
        });
        if (activeHits.length > 0) return;

        const feat = e.features?.[0];
        if (!feat) return;
        const cid = String(feat.properties?.id ?? '');
        const cname = String(feat.properties?.name ?? '');
        if (cid === propsRef.current.selectedCounty?.id) return;

        map.getCanvas().style.cursor = 'pointer';
        positionTooltip(e.point.x, e.point.y);
        const key = `ctx-${cid}`;
        if (hoveredFidRef.current !== key) {
          hoveredFidRef.current = key;
          setTooltipData({ id: cid, name: cname, isContextCounty: true });
          // Prefetch neighbor county on hover too!
          void loadTownsGeo(cid).catch(() => {});
          void loadCounty(propsRef.current.viewKey, cid).catch(() => {});
          requestAnimationFrame(() => positionTooltip(e.point.x, e.point.y));
        }
      };

      const handleContextLeave = () => {
        if (hoveredFidRef.current?.startsWith('ctx-')) {
          hoveredFidRef.current = null;
          setTooltipData(null);
          map.getCanvas().style.cursor = propsRef.current.level !== 'national' ? 'zoom-out' : '';
        }
      };

      // Unified click handler:
      // 1) Active polygon -> drill down (or toggle selected village)
      // 2) Neighbor muted county -> jump directly to that county!
      // 3) Ocean / empty background -> step back one level!
      map.on('click', (e) => {
        const visibleActive = interactiveLayers.filter(
          (id) => map.getLayoutProperty(id, 'visibility') !== 'none'
        );
        const activeHits = map.queryRenderedFeatures(e.point, { layers: visibleActive });

        const {
          level: curLevel,
          selectedCounty: curCounty,
          selectedVillage: curVillage,
          onSelectCounty: selC,
          onSelectTown: selT,
          onSelectVillage: selV,
          onStepBack: stepBack,
        } = propsRef.current;

        if (activeHits.length > 0) {
          const feat = activeHits[0];
          const fid = String(feat.properties?.id ?? '');
          const fname = String(feat.properties?.name ?? '');
          if (curLevel === 'national') {
            selC(fid, fname);
          } else if (curLevel === 'county') {
            selT(fid, fname);
          } else if (curLevel === 'village' && curVillage?.id === fid) {
            stepBack();
          } else {
            selV(fid, fname);
          }
          return;
        }

        if (curLevel !== 'national') {
          const ctxHits = map.queryRenderedFeatures(e.point, { layers: ['context-fill'] });
          if (ctxHits.length > 0) {
            const cFeat = ctxHits[0];
            const cid = String(cFeat.properties?.id ?? '');
            const cname = String(cFeat.properties?.name ?? '');
            if (cid && cid !== curCounty?.id) {
              selC(cid, cname);
              return;
            }
          }
          // Clicked ocean / empty space -> step back up one level
          stepBack();
        }
      });

      // Quick right-click (without drag) steps back one level
      map.on('contextmenu', (e) => {
        if (propsRef.current.level !== 'national') {
          e.preventDefault();
          propsRef.current.onStepBack();
        }
      });

      // Track cursor position for accurate zoom-in target detection
      map.on('mousemove', (e) => {
        lastMousePointRef.current = e.point;
      });

      // Bidirectional Semantic Zoom:
      // - Zoom IN past threshold -> automatically drill into the county/town under cursor (or center)
      // - Zoom OUT past threshold -> automatically step back up one level
      map.on('zoomend', (e) => {
        if (!e.originalEvent) return; // Ignore programmatic flyTo/fitBounds!
        if (Date.now() < animatingUntilRef.current) return;

        const {
          level: curLevel,
          onSelectCounty: selC,
          onSelectTown: selT,
          onStepBack: stepBack,
        } = propsRef.current;
        const z = map.getZoom();

        const pickTargetFeature = () => {
          const visibleActive = interactiveLayers.filter(
            (id) => map.getLayoutProperty(id, 'visibility') !== 'none'
          );
          if (lastMousePointRef.current) {
            const atCursor = map.queryRenderedFeatures(lastMousePointRef.current, {
              layers: visibleActive,
            });
            if (atCursor.length > 0) return atCursor[0];
          }
          const canvas = map.getCanvas();
          const centerPt = new maplibregl.Point(canvas.clientWidth / 2, canvas.clientHeight / 2);
          const atCenter = map.queryRenderedFeatures(centerPt, { layers: visibleActive });
          return atCenter.length > 0 ? atCenter[0] : null;
        };

        // 1. Zoom IN -> drill down (in-place, no camera snap!)
        if (curLevel === 'national' && z >= Math.max(8.2, baseZoomRef.current + 1.2)) {
          const target = pickTargetFeature();
          if (target) {
            const fid = String(target.properties?.id ?? '');
            const fname = String(target.properties?.name ?? '');
            if (fid) {
              lastTransitionByWheelRef.current = true;
              animatingUntilRef.current = Date.now() + 450;
              selC(fid, fname);
              return;
            }
          }
        } else if (
          curLevel === 'county' &&
          z >= Math.min(11.8, baseZoomRef.current + 1.35) &&
          z > baseZoomRef.current + 0.8
        ) {
          const target = pickTargetFeature();
          if (target) {
            const fid = String(target.properties?.id ?? '');
            const fname = String(target.properties?.name ?? '');
            if (fid) {
              lastTransitionByWheelRef.current = true;
              animatingUntilRef.current = Date.now() + 450;
              selT(fid, fname);
              return;
            }
          }
        }

        // 2. Zoom OUT -> step back (in-place, no camera snap!)
        if (
          (curLevel === 'town' || curLevel === 'village') &&
          z < Math.max(8.8, baseZoomRef.current - 1.35)
        ) {
          lastTransitionByWheelRef.current = true;
          animatingUntilRef.current = Date.now() + 450;
          stepBack();
        } else if (curLevel === 'county' && z < Math.min(7.4, baseZoomRef.current - 1.15)) {
          lastTransitionByWheelRef.current = true;
          animatingUntilRef.current = Date.now() + 450;
          stepBack();
        }
      });

      interactiveLayers.forEach((layerId) => {
        map.on('mousemove', layerId, handleMove);
        map.on('mouseleave', layerId, handleLeave);
      });
      map.on('mousemove', 'context-fill', handleContextMove);
      map.on('mouseleave', 'context-fill', handleContextLeave);

      setMapReady(true);
    });

    mapRef.current = map;
    return () => {
      if (prefetchTimerRef.current !== null) window.clearTimeout(prefetchTimerRef.current);
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Keyboard Escape shortcut to go back one level
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && level !== 'national') {
        onStepBack();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [level, onStepBack]);

  // Update dark/light theme paint properties (including labels!)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    map.setPaintProperty('background', 'background-color', darkMode ? '#0E141C' : '#EBF1F5');
    map.setPaintProperty('context-fill', 'fill-color', darkMode ? '#1A222C' : '#E3DFD7');
    map.setPaintProperty('context-line', 'line-color', darkMode ? '#293442' : '#CFC9BE');
    map.setPaintProperty('active-line', 'line-color', darkMode ? '#11161D' : '#FFFFFF');
    map.setPaintProperty('active-highlight', 'line-color', darkMode ? '#FBBF24' : '#1C1B19');
    map.setPaintProperty('active-labels', 'text-color', darkMode ? '#F3F5F8' : '#1C1B19');
    map.setPaintProperty(
      'active-labels',
      'text-halo-color',
      darkMode ? 'rgba(14, 20, 28, 0.88)' : 'rgba(255, 255, 255, 0.92)'
    );
  }, [darkMode, mapReady]);

  // Update context geo source (Taiwan counties underneath)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !contextGeo) return;
    const src = map.getSource('context-geo') as maplibregl.GeoJSONSource | undefined;
    if (src) {
      src.setData(level === 'national' ? { type: 'FeatureCollection', features: [] } : contextGeo);
    }
  }, [contextGeo, level, mapReady]);

  // Update active geo & label sources
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const src = map.getSource('active-geo') as maplibregl.GeoJSONSource | undefined;
    if (src) {
      hoveredIdRef.current = null;
      hoveredFidRef.current = null;
      setTooltipData(null);
      src.setData(enrichedActiveGeo);
    }
  }, [enrichedActiveGeo, mapReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const lblSrc = map.getSource('active-labels-src') as maplibregl.GeoJSONSource | undefined;
    if (lblSrc) {
      lblSrc.setData(labelPointsGeo);
      map.setLayoutProperty(
        'active-labels',
        'text-size',
        level === 'national' ? 12 : level === 'county' ? 12 : 11
      );
    }
  }, [labelPointsGeo, level, mapReady]);

  // Instant filter update for selected village / highlighted district (0ms, no setData!)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const ids = new Set<string>(highlightedMemberIds);
    if (selectedVillage?.id) ids.add(selectedVillage.id);
    map.setFilter('active-highlight', ['in', ['get', 'id'], ['literal', [...ids]]]);
  }, [highlightedMemberIds, selectedVillage, mapReady]);

  // Toggle 2D vs 2.5D/3D mode smoothly (zero setData!)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    if (is3D) {
      map.setLayoutProperty('active-extrusion', 'visibility', 'visible');
      map.setLayoutProperty('active-fill', 'visibility', 'none');
      map.easeTo({ pitch: 46, bearing: -14, duration: 480 });
    } else {
      map.setLayoutProperty('active-fill', 'visibility', 'visible');
      map.setLayoutProperty('active-extrusion', 'visibility', 'none');
      map.easeTo({ pitch: 0, bearing: 0, duration: 400 });
    }
  }, [is3D, mapReady]);

  // Smooth linear camera glide on click transitions; stay seamlessly in-place on wheel semantic zoom!
  const prevGeoRef = useRef<FeatureCollection | null>(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !activeGeo || activeGeo.features.length === 0) return;
    if (prevGeoRef.current === activeGeo) return;
    prevGeoRef.current = activeGeo;

    // If triggered by mouse wheel semantic zoom, keep camera exactly where user scrolled (zero snap/jitter!)
    if (lastTransitionByWheelRef.current) {
      lastTransitionByWheelRef.current = false;
      baseZoomRef.current = map.getZoom();
      return;
    }

    animatingUntilRef.current = Date.now() + 680;
    const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);

    if (level === 'national') {
      baseZoomRef.current = TAIWAN_ZOOM;
      map.easeTo({
        center: TAIWAN_CENTER,
        zoom: TAIWAN_ZOOM,
        pitch: is3D ? 46 : 0,
        bearing: is3D ? -14 : 0,
        duration: 480,
        easing: easeOutCubic,
      });
      return;
    }

    const bbox = computeSmartBbox(activeGeo, true);
    if (bbox) {
      map.fitBounds(bbox, {
        padding: { top: 68, bottom: 72, left: 48, right: 48 },
        linear: true,
        duration: 480,
        easing: easeOutCubic,
        maxZoom: level === 'county' ? 11.2 : 13.8,
        pitch: is3D ? 46 : 0,
        bearing: is3D ? -14 : 0,
      });
      map.once('moveend', () => {
        baseZoomRef.current = map.getZoom();
      });
    }
  }, [activeGeo, level, mapReady]);

  // Legend parties present in current view
  const legendParties = useMemo(() => {
    if (isReferendum) return [];
    const counts = new Map<string, number>();
    Object.values(unitMap).forEach((u) => {
      if (u.leadingParty) {
        counts.set(u.leadingParty, (counts.get(u.leadingParty) || 0) + 1);
      }
    });
    const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([p]) => p);
    return sorted.length > 0 ? sorted.slice(0, 6) : Object.keys(PARTY_COLORS).slice(0, 4);
  }, [unitMap, isReferendum]);

  const handleQuickJump = (center: [number, number], zoom: number) => {
    const map = mapRef.current;
    if (!map) return;
    baseZoomRef.current = zoom;
    animatingUntilRef.current = Date.now() + 850;
    map.flyTo({ center, zoom, duration: 620, essential: true });
  };

  return (
    <div className="map-stage">
      <div ref={containerRef} className="map-canvas" />
      <div className="map-vignette" aria-hidden="true" />

      {/* Top-Left Back Button + Breadcrumb Navigation */}
      <div className="map-top-left-bar">
        {level !== 'national' && (
          <button
            type="button"
            className="map-back-btn"
            onClick={onStepBack}
            title="返回上一層（也可點海洋空白處、右鍵、滾輪縮小或按 Esc）"
          >
            <ArrowLeft size={14} />
            <span>返回上一層</span>
          </button>
        )}

        <nav className="map-breadcrumb" aria-label="行政區層級導覽">
          <button
            type="button"
            className={`crumb-btn ${level === 'national' ? 'is-current' : ''}`}
            onClick={onResetToNational}
          >
            全臺
          </button>
          {selectedCounty && (
            <>
              <ChevronRight size={14} className="crumb-sep" />
              <button
                type="button"
                className={`crumb-btn ${level === 'county' ? 'is-current' : ''}`}
                onClick={onBackToCounty}
              >
                {selectedCounty.name}
              </button>
            </>
          )}
          {selectedTown && (
            <>
              <ChevronRight size={14} className="crumb-sep" />
              <button
                type="button"
                className={`crumb-btn ${level === 'town' ? 'is-current' : ''}`}
                onClick={onBackToTown}
              >
                {selectedTown.name}
              </button>
            </>
          )}
          {selectedVillage && (
            <>
              <ChevronRight size={14} className="crumb-sep" />
              <span className="crumb-btn is-current">{selectedVillage.name}</span>
            </>
          )}
        </nav>
      </div>

      {/* Bottom-Left Quick Jump Bar */}
      <div className="map-quick-jumps">
        <span className="quick-jump-icon" title="快速定位">
          <Compass size={14} />
        </span>
        {QUICK_JUMPS.map((q) => (
          <button
            key={q.label}
            type="button"
            className="quick-jump-btn"
            onClick={() => handleQuickJump(q.center, q.zoom)}
          >
            {q.label}
          </button>
        ))}
        {level !== 'national' && (
          <button
            type="button"
            className="quick-jump-btn is-reset"
            onClick={onResetToNational}
            title="返回全臺視角"
          >
            <RotateCcw size={12} />
            全臺
          </button>
        )}
      </div>

      {/* Bottom-Right Legend & 3D Metric Control */}
      <div className="map-legend-card">
        {is3D && (
          <div className="extrusion-toggle-row">
            <span className="extrusion-label">
              <Layers size={13} /> 3D 高度依據
            </span>
            <div className="segmented-mini">
              <button
                type="button"
                className={extrusionMetric === 'valid' ? 'active' : ''}
                onClick={() => onExtrusionMetricChange('valid')}
              >
                總有效票
              </button>
              <button
                type="button"
                className={extrusionMetric === 'margin' ? 'active' : ''}
                onClick={() => onExtrusionMetricChange('margin')}
              >
                領先票差
              </button>
            </div>
          </div>
        )}

        {isReferendum ? (
          <div className="ref-legend">
            <div className="ref-legend-labels">
              <span>不同意領先</span>
              <span>50%</span>
              <span>同意領先</span>
            </div>
            <div className="ref-legend-gradient" />
          </div>
        ) : (
          <div className="party-legend">
            {legendParties.map((p) => (
              <div key={p} className="legend-item">
                <span className="legend-swatch" style={{ backgroundColor: getPartyColor(p) }} />
                <span>{getPartyShort(p)}</span>
              </div>
            ))}
            <div className="legend-item">
              <span
                className="legend-swatch"
                style={{ backgroundColor: darkMode ? '#222A34' : '#E2DDD4' }}
              />
              <span>無此選舉</span>
            </div>
          </div>
        )}
      </div>

      {/* Zero-rerender GPU-positioned Floating Cursor Tooltip */}
      {tooltipData && (
        <div ref={tooltipElRef} className="map-tooltip">
          {tooltipData.isContextCounty ? (
            <>
              <div className="tooltip-header">
                <strong>{tooltipData.name}</strong>
                <span className="tooltip-dist">鄰近縣市</span>
              </div>
              <div className="tooltip-hint" style={{ marginTop: 2, borderTop: 'none', paddingTop: 0 }}>
                點擊直接飛移切換至此縣市
              </div>
            </>
          ) : (
            <>
              <div className="tooltip-header">
                <strong>{tooltipData.name}</strong>
                {tooltipData.unit?.districtName && (
                  <span className="tooltip-dist">{tooltipData.unit.districtName}</span>
                )}
              </div>
              {!tooltipData.unit ? (
                <div className="tooltip-empty">本區無此項選舉資料</div>
              ) : isReferendum ? (
                <div className="tooltip-body">
                  <div className="tooltip-row">
                    <span style={{ color: '#0E8A84', fontWeight: 600 }}>同意</span>
                    <span className="tabular-nums">
                      {formatNumber(tooltipData.unit.agree)} ({formatPct(tooltipData.unit.agreePct)})
                    </span>
                  </div>
                  <div className="tooltip-row">
                    <span style={{ color: '#C84B31', fontWeight: 600 }}>不同意</span>
                    <span className="tabular-nums">
                      {formatNumber(tooltipData.unit.disagree)} (
                      {formatPct(tooltipData.unit.disagreePct)})
                    </span>
                  </div>
                </div>
              ) : (
                <div className="tooltip-body">
                  <div className="tooltip-leader">
                    <span
                      className="legend-swatch"
                      style={{ backgroundColor: getPartyColor(tooltipData.unit.leadingParty) }}
                    />
                    <span className="tooltip-leader-name">
                      {tooltipData.unit.leadingName || getPartyShort(tooltipData.unit.leadingParty)}
                    </span>
                    <span className="tooltip-pct tabular-nums">
                      {formatPct(tooltipData.unit.leadingPct)}
                    </span>
                  </div>
                  <div className="tooltip-meta tabular-nums">
                    <span>有效票 {formatNumber(tooltipData.unit.valid)}</span>
                    {tooltipData.unit.margin > 0 && (
                      <span>差 {formatNumber(tooltipData.unit.margin)}</span>
                    )}
                  </div>
                </div>
              )}
              <div className="tooltip-hint">
                {level === 'national'
                  ? '點擊進入縣市鄉鎮地圖'
                  : level === 'county'
                  ? '點擊進村里・右鍵／滾輪縮小回全臺'
                  : '點擊看投開票所・右鍵／滾輪縮小回上層'}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
