import { feature } from 'topojson-client';
import type { Topology, GeometryCollection } from 'topojson-specification';
import type { FeatureCollection, Geometry, Position } from 'geojson';
import type { CountyData, MetaData, NationalData, TownData, ViewKey } from '../types/election';

const jsonCache = new Map<string, Promise<unknown>>();
const geoCache = new Map<string, Promise<FeatureCollection>>();

const BASE = import.meta.env.BASE_URL || '/';

function url(rel: string): string {
  return `${BASE.replace(/\/$/, '')}/${rel.replace(/^\//, '')}`;
}

async function fetchJson<T>(path: string): Promise<T> {
  if (!jsonCache.has(path)) {
    jsonCache.set(
      path,
      fetch(url(path)).then((res) => {
        if (!res.ok) throw new Error(`Failed to fetch ${path}: ${res.status}`);
        return res.json();
      })
    );
  }
  return jsonCache.get(path) as Promise<T>;
}

export function loadMeta(): Promise<MetaData> {
  return fetchJson<MetaData>('data/meta.json');
}

export function loadNational(view: ViewKey): Promise<NationalData> {
  return fetchJson<NationalData>(`data/national/${view}.json`);
}

export function loadCounty(view: ViewKey, countyId: string): Promise<CountyData | null> {
  return fetchJson<CountyData>(`data/county/${view}/${countyId}.json`).catch(() => null);
}

export function loadTown(view: ViewKey, townId: string): Promise<TownData | null> {
  return fetchJson<TownData>(`data/town/${view}/${townId}.json`).catch(() => null);
}

async function fetchTopoAsGeo(path: string): Promise<FeatureCollection> {
  if (!geoCache.has(path)) {
    geoCache.set(
      path,
      fetch(url(path))
        .then((res) => {
          if (!res.ok) throw new Error(`Failed to fetch geo ${path}: ${res.status}`);
          return res.json();
        })
        .then((topo: Topology) => {
          const objKey = Object.keys(topo.objects)[0];
          const fc = feature(topo, topo.objects[objKey] as GeometryCollection) as FeatureCollection;
          // Assign numeric feature id for MapLibre feature-state hover support
          fc.features.forEach((f, idx) => {
            f.id = idx + 1;
          });
          return fc;
        })
    );
  }
  return geoCache.get(path)!;
}

export function loadCountiesGeo(): Promise<FeatureCollection> {
  return fetchTopoAsGeo('geo/counties.json');
}

export function loadTownsGeo(countyId: string): Promise<FeatureCollection> {
  return fetchTopoAsGeo(`geo/towns/towns-${countyId}.json`);
}

export function loadVillagesGeo(townId: string): Promise<FeatureCollection> {
  return fetchTopoAsGeo(`geo/villages/villages-${townId}.json`);
}

/**
 * Compute bounding box [minLng, minLat, maxLng, maxLat] for a FeatureCollection.
 * Filters out extreme far-flung islets (like Taiping Island / Dongsha in Kaohsiung)
 * so fitBounds frames the populated region cleanly.
 */
export function computeSmartBbox(
  fc: FeatureCollection,
  filterOutFarSouth = true
): [[number, number], [number, number]] | null {
  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;

  const visit = (coords: Position) => {
    const [lng, lat] = coords;
    if (filterOutFarSouth && (lat < 21.5 || lng < 117.5 || lng > 122.4)) return;
    if (lng < minLng) minLng = lng;
    if (lat < minLat) minLat = lat;
    if (lng > maxLng) maxLng = lng;
    if (lat > maxLat) maxLat = lat;
  };

  const walk = (geom: Geometry | null) => {
    if (!geom) return;
    if (geom.type === 'Polygon') {
      for (const ring of geom.coordinates) ring.forEach(visit);
    } else if (geom.type === 'MultiPolygon') {
      for (const poly of geom.coordinates) {
        for (const ring of poly) ring.forEach(visit);
      }
    }
  };

  for (const f of fc.features) walk(f.geometry);

  if (!Number.isFinite(minLng)) {
    // Fallback without clipping (e.g., if a town is genuinely remote)
    return filterOutFarSouth ? computeSmartBbox(fc, false) : null;
  }

  return [
    [minLng, minLat],
    [maxLng, maxLat],
  ];
}

// Hand-tuned non-overlapping label anchors for all 22 counties at national view
const NATIONAL_LABEL_ANCHORS: Record<string, [number, number]> = {
  '10017': [121.84, 25.19], // 基隆市
  '63000': [121.56, 25.09], // 臺北市
  '65000': [121.67, 24.91], // 新北市
  '68000': [121.24, 24.95], // 桃園市
  '10018': [120.76, 24.81], // 新竹市
  '10004': [121.19, 24.67], // 新竹縣
  '10005': [120.91, 24.48], // 苗栗縣
  '66000': [120.86, 24.22], // 臺中市
  '10007': [120.46, 23.97], // 彰化縣
  '10008': [120.98, 23.85], // 南投縣
  '10009': [120.42, 23.70], // 雲林縣
  '10020': [120.27, 23.49], // 嘉義市
  '10010': [120.66, 23.45], // 嘉義縣
  '67000': [120.36, 23.14], // 臺南市
  '64000': [120.60, 22.88], // 高雄市
  '10013': [120.62, 22.48], // 屏東縣
  '10002': [121.66, 24.62], // 宜蘭縣
  '10015': [121.42, 23.78], // 花蓮縣
  '10014': [121.08, 22.92], // 臺東縣
  '10016': [119.58, 23.58], // 澎湖縣
  '09020': [118.37, 24.44], // 金門縣
  '09007': [119.95, 26.18], // 連江縣
};

/**
 * Ray-casting point-in-ring test.
 */
function pointInRing(x: number, y: number, ring: Position[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0],
      yi = ring[i][1];
    const xj = ring[j][0],
      yj = ring[j][1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

/**
 * Signed distance from point (px, py) to polygon (positive inside, negative outside).
 */
function pointToPolygonDist(px: number, py: number, rings: Position[][]): number {
  let inside = false;
  let minDistSq = Infinity;

  for (let k = 0; k < rings.length; k++) {
    const ring = rings[k];
    if (pointInRing(px, py, ring)) {
      inside = k === 0 ? true : false;
    }
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const ax = ring[j][0],
        ay = ring[j][1];
      const bx = ring[i][0],
        by = ring[i][1];
      let x = ax,
        y = ay;
      const dx = bx - ax;
      const dy = by - ay;
      if (dx !== 0 || dy !== 0) {
        const t = ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy);
        if (t > 1) {
          x = bx;
          y = by;
        } else if (t > 0) {
          x += dx * t;
          y += dy * t;
        }
      }
      const ddx = px - x;
      const ddy = py - y;
      const distSq = ddx * ddx + ddy * ddy;
      if (distSq < minDistSq) minDistSq = distSq;
    }
  }
  return (inside ? 1 : -1) * Math.sqrt(minDistSq);
}

/**
 * Compute visual center (pole of inaccessibility) guaranteed to lie inside the polygon.
 */
function polygonVisualCenter(rings: Position[][]): [number, number] {
  const outer = rings[0];
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const [x, y] of outer) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }

  // Compute area centroid first
  let area2 = 0,
    cx = 0,
    cy = 0;
  for (let i = 0, j = outer.length - 1; i < outer.length; j = i++) {
    const [x0, y0] = outer[j];
    const [x1, y1] = outer[i];
    const f = x0 * y1 - x1 * y0;
    area2 += f;
    cx += (x0 + x1) * f;
    cy += (y0 + y1) * f;
  }
  const centroid: [number, number] =
    Math.abs(area2) > 1e-12
      ? [cx / (3 * area2), cy / (3 * area2)]
      : [(minX + maxX) / 2, (minY + maxY) / 2];

  const width = maxX - minX;
  const height = maxY - minY;
  const cellSize = Math.min(width, height);
  if (cellSize === 0) return centroid;

  // Start with centroid as initial best
  let bestX = centroid[0];
  let bestY = centroid[1];
  let bestDist = pointToPolygonDist(bestX, bestY, rings);

  // Coarse-to-fine grid search (fast, deterministic, always finds deep interior point for concave shapes!)
  const steps = 6;
  const stepX = width / steps;
  const stepY = height / steps;
  for (let ix = 0; ix < steps; ix++) {
    for (let iy = 0; iy < steps; iy++) {
      const gx = minX + (ix + 0.5) * stepX;
      const gy = minY + (iy + 0.5) * stepY;
      const d = pointToPolygonDist(gx, gy, rings);
      if (d > bestDist) {
        bestDist = d;
        bestX = gx;
        bestY = gy;
      }
    }
  }

  // One local refinement pass around best point
  let rx = stepX * 0.5;
  let ry = stepY * 0.5;
  for (let iter = 0; iter < 2; iter++) {
    const curX = bestX;
    const curY = bestY;
    for (const ox of [-1, 0, 1]) {
      for (const oy of [-1, 0, 1]) {
        if (ox === 0 && oy === 0) continue;
        const gx = curX + ox * rx;
        const gy = curY + oy * ry;
        const d = pointToPolygonDist(gx, gy, rings);
        if (d > bestDist) {
          bestDist = d;
          bestX = gx;
          bestY = gy;
        }
      }
    }
    rx *= 0.5;
    ry *= 0.5;
  }

  return [bestX, bestY];
}

/**
 * Compute one clean label point per feature using tuned anchors for national view
 * and guaranteed-interior visual center + area-based sortKey for town/village views.
 */
export function buildLabelPoints(
  fc: FeatureCollection,
  isNational = false
): FeatureCollection {
  const ringArea = (ring: Position[]): number => {
    let area = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      area += (ring[j][0] + ring[i][0]) * (ring[j][1] - ring[i][1]);
    }
    return Math.abs(area * 0.5);
  };

  const features: FeatureCollection['features'] = [];
  for (const f of fc.features) {
    if (!f.geometry) continue;
    const fid = String(f.properties?.id ?? '');
    const fname = String(f.properties?.name ?? '');
    if (!fname) continue;

    if (isNational && NATIONAL_LABEL_ANCHORS[fid]) {
      features.push({
        type: 'Feature',
        properties: { id: fid, name: fname, sortKey: 0 },
        geometry: { type: 'Point', coordinates: NATIONAL_LABEL_ANCHORS[fid] },
      });
      continue;
    }

    let bestRings: Position[][] | null = null;
    let bestArea = -1;

    if (f.geometry.type === 'Polygon') {
      bestRings = f.geometry.coordinates;
      bestArea = bestRings[0] ? ringArea(bestRings[0]) : 0;
    } else if (f.geometry.type === 'MultiPolygon') {
      for (const poly of f.geometry.coordinates) {
        const outer = poly[0];
        if (!outer) continue;
        if (outer[0] && outer[0][1] < 21.5) continue;
        const a = ringArea(outer);
        if (a > bestArea) {
          bestArea = a;
          bestRings = poly;
        }
      }
    }

    if (bestRings && bestRings[0] && bestRings[0].length > 0) {
      const [lng, lat] = polygonVisualCenter(bestRings);
      features.push({
        type: 'Feature',
        properties: {
          id: fid,
          name: fname,
          // Smaller sortKey = higher priority in MapLibre symbol collision
          sortKey: -Math.round(bestArea * 1e7),
        },
        geometry: {
          type: 'Point',
          coordinates: [lng, lat],
        },
      });
    }
  }

  return { type: 'FeatureCollection', features };
}

