// The Coverage Zones map: the service area's outline, its zones and the
// polygon being drawn, over the same map tiles as every other map.
import { useEffect } from 'react';
import { MapContainer, CircleMarker, Polygon, Polyline, Tooltip, useMap, useMapEvents } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import { MapTiles } from '@/components/MapTiles';

export interface GeoJsonPolygon {
  type: 'Polygon';
  coordinates: number[][][];
}

export interface MapZone {
  id: number;
  name: string;
  color?: string | null;
  boundary?: GeoJsonPolygon | null;
}

/** [lng, lat], the order GeoJSON uses. */
export type LngLat = [number, number];
type LatLng = [number, number];

// Shown until there is a shape to frame.
const FALLBACK_CENTER: LatLng = [19.4326, -99.1332];
const FALLBACK_ZOOM = 11;

function ring(boundary: GeoJsonPolygon | null | undefined): LatLng[] {
  return (boundary?.coordinates?.[0] ?? []).map(([lng, lat]) => [lat, lng]);
}

/** The corners of a box around every given boundary, or null with none. */
export function boundsOf(shapes: Array<{ boundary?: GeoJsonPolygon | null }>): [LatLng, LatLng] | null {
  const points = shapes.flatMap(shape => ring(shape.boundary));
  if (points.length === 0) return null;
  const lats = points.map(([lat]) => lat);
  const lngs = points.map(([, lng]) => lng);
  return [[Math.min(...lats), Math.min(...lngs)], [Math.max(...lats), Math.max(...lngs)]];
}

// Moves the view when the framed shapes change, not on every render, so
// panning and zooming by hand stay where the user left them.
function FitTo({ bounds }: { bounds: [LatLng, LatLng] | null }) {
  const map = useMap();
  const key = bounds ? bounds.flat().join(',') : '';
  useEffect(() => {
    if (bounds) map.fitBounds(bounds, { padding: [24, 24], maxZoom: 17 });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, map]);
  return null;
}

function ClickCatcher({ enabled, onPick }: { enabled: boolean; onPick: (point: LngLat) => void }) {
  useMapEvents({
    click(e) {
      if (enabled) onPick([Number(e.latlng.lng.toFixed(6)), Number(e.latlng.lat.toFixed(6))]);
    },
  });
  return null;
}

interface ZoneMapCanvasProps {
  zones: MapZone[];
  areaBoundary: GeoJsonPolygon | null;
  areaColor: string;
  selectedZoneId: number | null;
  drawingMode: boolean;
  draftVertices: LngLat[];
  /** The finished polygon waiting to be saved. */
  draftBoundary: GeoJsonPolygon | null;
  frame: [LatLng, LatLng] | null;
  onMapClick: (point: LngLat) => void;
  onZoneClick: (id: number) => void;
}

const DRAFT = '#f59e0b';

export function ZoneMapCanvas({
  zones, areaBoundary, areaColor, selectedZoneId, drawingMode, draftVertices, draftBoundary,
  frame, onMapClick, onZoneClick,
}: ZoneMapCanvasProps) {
  const outline = ring(areaBoundary);
  const draft: LatLng[] = draftVertices.map(([lng, lat]) => [lat, lng]);
  const finished = ring(draftBoundary);

  return (
    <MapContainer
      center={FALLBACK_CENTER}
      zoom={FALLBACK_ZOOM}
      style={{ height: '100%', minHeight: 400, cursor: drawingMode ? 'crosshair' : undefined }}
    >
      <MapTiles />
      <FitTo bounds={frame} />
      <ClickCatcher enabled={drawingMode} onPick={onMapClick} />

      {outline.length >= 3 && (
        <Polygon
          positions={outline}
          interactive={false}
          pathOptions={{ color: areaColor, weight: 2, dashArray: '8 5', fill: false }}
          data-testid="area-outline"
        />
      )}

      {zones.map(zone => {
        const positions = ring(zone.boundary);
        if (positions.length < 3) return null;
        const color = zone.color ?? '#3B82F6';
        return (
          <Polygon
            key={zone.id}
            positions={positions}
            // While drawing, a click inside a zone adds a corner there.
            interactive={!drawingMode}
            pathOptions={{ color, weight: zone.id === selectedZoneId ? 3.5 : 2, fillColor: color, fillOpacity: 0.2 }}
            eventHandlers={{ click: () => onZoneClick(zone.id) }}
          >
            <Tooltip permanent direction="center" opacity={0.9}>{zone.name}</Tooltip>
          </Polygon>
        );
      })}

      {finished.length >= 3 && draft.length === 0 && (
        <Polygon positions={finished} interactive={false}
          pathOptions={{ color: DRAFT, weight: 2, dashArray: '4 3', fillColor: DRAFT, fillOpacity: 0.15 }} />
      )}

      {draft.length > 1 && (
        <Polyline positions={draft} interactive={false} pathOptions={{ color: DRAFT, weight: 2, dashArray: '4 3' }} />
      )}
      {draft.length > 2 && (
        <Polyline positions={[draft[draft.length - 1], draft[0]]} interactive={false}
          pathOptions={{ color: DRAFT, weight: 1, dashArray: '2 4', opacity: 0.6 }} />
      )}
      {draft.map((point, i) => (
        <CircleMarker key={i} center={point} radius={5} interactive={false}
          pathOptions={{ color: '#fff', weight: 1.5, fillColor: i === 0 ? '#10b981' : DRAFT, fillOpacity: 1 }} />
      ))}
    </MapContainer>
  );
}
