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
import { computeSmartBbox } from '../utils/dataLoader';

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
  const [tooltipData, setTooltipData] = useState<TooltipData | null>(null);
  const [mapReady, setMapReady] = useState(false);

  // Keep latest callbacks/props in refs for MapLibre event listeners
  const propsRef = useRef({
    level,
    unitMap,
    selectedVillage,
    onSelectCounty,
    onSelectTown,
    onSelectVillage,
    onStepBack,
  });
  propsRef.current = {
    level,
    unitMap,
    selectedVillage,
    onSelectCounty,
    onSelectTown,
    onSelectVillage,
    onStepBack,
  };

  const isReferendum = viewKey === 'referendum';

  // GeoJSON enrichment: NEVER depends on is3D, selectedVillage, or highlightedMemberIds!
  // This avoids expensive WebGL re-triangulation on hover, selection, or 2D/3D toggle.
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

  // Initialize MapLibre once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: {
        version: 8,
        sources: {},
        layers: [
          {
            id: 'background',
            type: 'background',
            paint: {
              'background-color': darkMode ? '#0E141C' : '#EBF1F5',
              'background-color-transition': { duration: 300 },
            },
          },
        ],
      },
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

      // Muted background Taiwan landmass context when drilled down
      map.addLayer({
        id: 'context-fill',
        type: 'fill',
        source: 'context-geo',
        paint: {
          'fill-color': darkMode ? '#1A222C' : '#E3DFD7',
          'fill-opacity': 0.55,
        },
      });

      map.addLayer({
        id: 'context-line',
        type: 'line',
        source: 'context-geo',
        paint: {
          'line-color': darkMode ? '#293442' : '#CFC9BE',
          'line-width': 0.8,
        },
      });

      // 2D choropleth fill layer
      map.addLayer({
        id: 'active-fill',
        type: 'fill',
        source: 'active-geo',
        paint: {
          'fill-color': ['get', 'fillColor'],
          'fill-color-transition': { duration: 320 },
          'fill-opacity': [
            'case',
            ['boolean', ['feature-state', 'hover'], false],
            0.96,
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
          'fill-extrusion-color-transition': { duration: 320 },
          'fill-extrusion-height': ['get', 'height'],
          'fill-extrusion-height-transition': { duration: 420 },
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

      // Dynamic filter-based highlight layer (instant, zero setData cost!)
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

      const interactiveLayers = ['active-fill', 'active-extrusion'];

      const positionTooltip = (x: number, y: number) => {
        const el = tooltipElRef.current;
        if (!el || !containerRef.current) return;
        const maxW = containerRef.current.clientWidth - 236;
        const tx = Math.max(10, Math.min(x + 16, maxW));
        const ty = Math.max(12, y - 12);
        el.style.transform = `translate3d(${tx}px, ${ty}px, 0)`;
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

        // Move DOM directly without React re-render!
        positionTooltip(e.point.x, e.point.y);

        // Only trigger React state update when hovered feature actually changes
        if (hoveredFidRef.current !== fid) {
          hoveredFidRef.current = fid;
          setTooltipData({
            id: fid,
            name: fname,
            unit: propsRef.current.unitMap[fid],
          });
          // Ensure position is applied on next frame when tooltip mounts
          requestAnimationFrame(() => positionTooltip(e.point.x, e.point.y));
        }
      };

      const handleLeave = () => {
        map.getCanvas().style.cursor = propsRef.current.level !== 'national' ? 'zoom-out' : '';
        if (hoveredIdRef.current !== null) {
          map.setFeatureState({ source: 'active-geo', id: hoveredIdRef.current }, { hover: false });
          hoveredIdRef.current = null;
        }
        if (hoveredFidRef.current !== null) {
          hoveredFidRef.current = null;
          setTooltipData(null);
        }
      };

      // Unified map click handler:
      // - Click an active polygon -> drill down (or toggle village)
      // - Click outside active polygons (ocean or surrounding landmass) -> step back up one level!
      map.on('click', (e) => {
        const activeHits = map.queryRenderedFeatures(e.point, {
          layers: interactiveLayers.filter((id) => map.getLayoutProperty(id, 'visibility') !== 'none'),
        });

        const {
          level: curLevel,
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
            // Clicking the already-selected village returns to town overview
            stepBack();
          } else {
            selV(fid, fname);
          }
        } else if (curLevel !== 'national') {
          // Clicked outside active region -> go back one level!
          stepBack();
        }
      });

      interactiveLayers.forEach((layerId) => {
        map.on('mousemove', layerId, handleMove);
        map.on('mouseleave', layerId, handleLeave);
      });

      setMapReady(true);
    });

    mapRef.current = map;
    return () => {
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

  // Update dark/light theme paint properties
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    map.setPaintProperty('background', 'background-color', darkMode ? '#0E141C' : '#EBF1F5');
    map.setPaintProperty('context-fill', 'fill-color', darkMode ? '#1A222C' : '#E3DFD7');
    map.setPaintProperty('context-line', 'line-color', darkMode ? '#293442' : '#CFC9BE');
    map.setPaintProperty('active-line', 'line-color', darkMode ? '#11161D' : '#FFFFFF');
    map.setPaintProperty('active-highlight', 'line-color', darkMode ? '#FBBF24' : '#1C1B19');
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

  // Update active geo source whenever enriched data changes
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
      map.easeTo({ pitch: 46, bearing: -14, duration: 550 });
    } else {
      map.setLayoutProperty('active-fill', 'visibility', 'visible');
      map.setLayoutProperty('active-extrusion', 'visibility', 'none');
      map.easeTo({ pitch: 0, bearing: 0, duration: 450 });
    }
  }, [is3D, mapReady]);

  // Smooth flyTo / fitBounds ONLY when activeGeo geometry changes (not on village click or tab switch!)
  const prevGeoRef = useRef<FeatureCollection | null>(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !activeGeo || activeGeo.features.length === 0) return;
    if (prevGeoRef.current === activeGeo) return;
    prevGeoRef.current = activeGeo;

    if (level === 'national') {
      map.flyTo({
        center: TAIWAN_CENTER,
        zoom: TAIWAN_ZOOM,
        pitch: is3D ? 46 : 0,
        bearing: is3D ? -14 : 0,
        duration: 650,
        essential: true,
      });
      return;
    }

    const bbox = computeSmartBbox(activeGeo, true);
    if (bbox) {
      map.fitBounds(bbox, {
        padding: { top: 68, bottom: 72, left: 48, right: 48 },
        duration: 650,
        maxZoom: level === 'county' ? 11.2 : 13.8,
        pitch: is3D ? 46 : 0,
        bearing: is3D ? -14 : 0,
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
    map.flyTo({ center, zoom, duration: 650, essential: true });
  };

  return (
    <div className="map-stage">
      <div ref={containerRef} className="map-canvas" />

      {/* Top-Left Back Button + Breadcrumb Navigation */}
      <div className="map-top-left-bar">
        {level !== 'national' && (
          <button
            type="button"
            className="map-back-btn"
            onClick={onStepBack}
            title="返回上一層（也可點擊地圖空白處或按 Esc）"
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
              ? '點擊進入村里地圖・點空白處回全臺'
              : '點擊檢視投開票所・點空白處回上一層'}
          </div>
        </div>
      )}
    </div>
  );
}
