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
