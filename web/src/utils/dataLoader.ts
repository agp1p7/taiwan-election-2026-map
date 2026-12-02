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
 * Compute one clean label point per feature using tuned anchors for national view
 * and largest polygon ring centroid + area-based sortKey for town/village views.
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

  const ringCenter = (ring: Position[]): [number, number] => {
    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity;
    for (const [x, y] of ring) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
    return [(minX + maxX) / 2, (minY + maxY) / 2];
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

    let bestRing: Position[] | null = null;
    let bestArea = -1;

    if (f.geometry.type === 'Polygon') {
      bestRing = f.geometry.coordinates[0] || null;
      bestArea = bestRing ? ringArea(bestRing) : 0;
    } else if (f.geometry.type === 'MultiPolygon') {
      for (const poly of f.geometry.coordinates) {
        const outer = poly[0];
        if (!outer) continue;
        if (outer[0] && outer[0][1] < 21.5) continue;
        const a = ringArea(outer);
        if (a > bestArea) {
          bestArea = a;
          bestRing = outer;
        }
      }
    }

    if (bestRing && bestRing.length > 0) {
      const [lng, lat] = ringCenter(bestRing);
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

