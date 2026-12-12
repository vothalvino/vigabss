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
import { createContext, useContext, useEffect, type ReactNode } from 'react';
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

interface SharedMapProps {
  /** Where this layer's things are, when it has any. */
  center: LatLng;
  zoom: number;
  bounds?: LatLng[];
  /** False while the layer has nothing placed: it must not move the map. */
  located: boolean;
  /** Changes when the layer shows something else, such as another network. */
  viewKey?: string;
  height: number;
  children: ReactNode;
}

// Shows the layer's own area when the layer is switched on or changes subject.
function MoveTo({ center, zoom, bounds, located, viewKey }: Omit<SharedMapProps, 'height' | 'children'>) {
  const map = useMap();
  useEffect(() => {
    if (!located) return;
    if (bounds && bounds.length > 1) map.fitBounds(bounds, { padding: [40, 40] });
    else map.setView(center, zoom);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, located, viewKey]);
  return null;
}

export function SharedMap({ center, zoom, bounds, located, viewKey, height, children }: SharedMapProps) {
  const shared = useContext(MapPanelsContext) !== undefined;
  if (shared) return <><MoveTo center={center} zoom={zoom} bounds={bounds} located={located} viewKey={viewKey} />{children}</>;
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
