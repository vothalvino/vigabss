// =============================================================================
// One map for the Topology page's layers
// =============================================================================
// The equipment tree, the links with their utilization, and the customers with
// the fiber routes were three tabs, each with a map of its own. They are layers
// of one map now. A layer keeps its own code: it wraps what it draws in
// <SharedMap> and everything else (its controls, legend and lists) in
// <MapPanel>. Inside the page's one map, SharedMap draws onto that map and
// MapPanel shows up under it; on its own, a layer still gets a map of its own.
// =============================================================================
import { createContext, useContext, useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { MapContainer, useMap } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import { MapTiles } from '@/components/MapTiles';

type LatLng = [number, number];

/** Where the layers' panels go, set by the page that owns the one map. */
export const MapPanelsContext = createContext<HTMLElement | null | undefined>(undefined);

export function MapPanel({ title, children }: { title: string; children: ReactNode }) {
  const panels = useContext(MapPanelsContext);
  if (panels === undefined) return <div>{children}</div>;
  if (panels === null) return null;
  return createPortal(
    <section aria-label={title} style={{ marginTop: 16, paddingTop: 12, borderTop: '1px solid var(--border-color, #e2e8f0)' }}>
      <h3 style={{ margin: '0 0 8px', fontSize: '1rem' }}>{title}</h3>
      {children}
    </section>,
    panels,
  );
}

/**
 * How a layer tells the page's one map where its things are. The map fits what
 * every switched-on layer reports, so switching a layer on widens the view to
 * take it in and never throws the others out of sight.
 */
export const MapViewContext = createContext<((layer: string, view: LayerView | null) => void) | null>(null);
export interface LayerView { key: string; points: LatLng[] }

const CLOSE_UP = 15;

/** Inside the page's one map: fits it to what the layers reported. */
export function FitLayers({ views }: { views: Record<string, LayerView> }) {
  const map = useMap();
  // Which layers are on and what each shows. A change here always refits.
  const shown = Object.keys(views).sort().map(id => `${id}:${views[id].key}`).join('|');
  // How many places each has. A layer loads its places in more than one
  // request, and a site or device can be added while the map is open: the map
  // then widens only if a place fell outside it, so moving or dropping a place
  // inside the view leaves the user's zoom alone.
  const counts = Object.keys(views).sort().map(id => views[id].points.length).join('|');
  const fitted = useRef<string | null>(null);
  useEffect(() => {
    // The API sends some coordinates as text, which Leaflet's bounds check
    // takes for a nested list and never returns from.
    const points = Object.values(views).flatMap(view => view.points).map((point): LatLng => [Number(point[0]), Number(point[1])]);
    if (points.length === 0) return;
    const sameLayers = fitted.current === shown;
    fitted.current = shown;
    if (sameLayers && points.every(point => map.getBounds().contains(point))) return;
    if (points.length === 1) map.setView(points[0], CLOSE_UP);
    else map.fitBounds(points, { padding: [40, 40], maxZoom: 17 });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, shown, counts]);
  return null;
}

interface SharedMapProps {
  /** Where the layer's map starts when it stands alone. */
  center: LatLng;
  zoom: number;
  /** Every place the layer draws. */
  bounds?: LatLng[];
  /** False while the layer has nothing placed: it must not move the map. */
  located: boolean;
  /** Changes when the layer shows something else, such as another network. */
  viewKey?: string;
  height: number;
  children: ReactNode;
}

// Reports the layer's places to the page's map for as long as the layer is on.
function Report({ center, bounds, located, viewKey }: Omit<SharedMapProps, 'height' | 'children' | 'zoom'>) {
  const report = useContext(MapViewContext);
  const layer = useId();
  const points: LatLng[] = !located ? [] : bounds && bounds.length > 0 ? bounds : [center];
  const places = points.map(point => point.join(',')).join(';');
  useEffect(() => {
    report?.(layer, { key: viewKey ?? '', points });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [report, layer, viewKey, places]);
  useEffect(() => () => report?.(layer, null), [report, layer]);
  return null;
}

export function SharedMap({ center, zoom, bounds, located, viewKey, height, children }: SharedMapProps) {
  const shared = useContext(MapPanelsContext) !== undefined;
  if (shared) return <><Report center={center} bounds={bounds} located={located} viewKey={viewKey} />{children}</>;
  return (
    <MapContainer
      key={viewKey}
      {...(bounds && bounds.length > 1 ? { bounds, boundsOptions: { padding: [40, 40] as [number, number] } } : { center, zoom })}
      style={{ height, borderRadius: 8 }}
    >
      <MapTiles />
      {children}
    </MapContainer>
  );
}
