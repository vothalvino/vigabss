// =============================================================================
// VigaBSS 5.0 — Topology Map Page (§13)
// =============================================================================
// Three-tab page:
//   Tab 1 — Network Topology: Leaflet map with device nodes, link polylines,
//            utilization coloring, layer selector, device search.
//   Tab 2 — Geographic Map: customer pins, service area polygons, fiber
//            route polylines, infrastructure pins.
//   Tab 3 — Dependency Analysis: device impact analysis, cascade chain,
//            dual-homed device list, dependency edge management.
// =============================================================================

import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMutation } from '@/api/useMutation';
import { MapContainer, CircleMarker, Polyline, Popup, Tooltip, useMapEvents } from 'react-leaflet';
import { FitLayers, MapPanel, MapPanelsContext, MapViewContext, SharedMap, type LayerView } from './topology/sharedMap';
import { useTabParam } from '@/lib/useTabParam';
import { useAuth } from '@/auth/AuthContext';
import { can } from '@/auth/permissions';
import 'leaflet/dist/leaflet.css';
import { MapTiles } from '@/components/MapTiles';
import { api } from '@/api/client';
import { styles } from './crudStyles';
import { NetworkFabricTab } from './topology/NetworkFabricTab';
import { NetworkTreeTab } from './topology/NetworkTreeTab';
import { NetworkMapTab } from './topology/NetworkMapTab';
import { IncidentsTab } from './topology/IncidentsTab';
import { parseApiError } from '@/api/errors';
import { apiFetch } from '@/api/apiFetch';
import { NetworkLinksTable } from './topology/NetworkLinksTable';
import { useNoDevices, DemoDataNote } from '@/lib/networkDemo';
import { DEMO_CUSTOMERS, DEMO_DUAL_HOMED, DEMO_FIBER, DEMO_IMPACT, DEMO_INFRASTRUCTURE, demoGraph } from './topology/demoNetwork';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface DeviceNode {
  /** A device's id, or "nas-<id>" for a NAS router (drawn at its site). */
  id: number | string;
  kind?: 'nas';
  nas_id?: number;
  name: string;
  type: string;
  role: string;
  status: string;
  ip_address: string | null;
  latitude: number | null;
  longitude: number | null;
  site_name: string | null;
}

interface LinkEdge {
  id: number;
  source: number;
  target: number;
  medium: string;
  status: string;
  bandwidth_mbps: number | null;
  utilization: number | null;
}

interface NetworkGraph {
  nodes: DeviceNode[];
  nas_without_location?: { id: number; name: string; site_name: string | null }[];
  edges: LinkEdge[];
}

interface CustomerLocation {
  id: number;
  name: string;
  latitude: number;
  longitude: number;
  address: string | null;
  status: string;
}

interface InfraPin {
  id: number;
  name: string;
  type: string;
  latitude: number;
  longitude: number;
  address: string | null;
}

interface FiberRoute {
  id: number;
  name: string;
  status: string;
  gis_path: unknown;
  segments: Array<{ id: number; coordinates: unknown; status: string }>;
}

interface ImpactAnalysis {
  device: DeviceNode | null;
  impacted: Array<DeviceNode & { dependency_type: string; is_redundant: boolean }>;
  edge_count: number;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Leaflet color for link utilization 0-100 */
function utilizationColor(pct: number | null): string {
  if (pct === null) return '#94a3b8';  // gray — no data
  if (pct < 50) return '#22c55e';      // green
  if (pct < 80) return '#f59e0b';      // amber
  return '#ef4444';                     // red
}

/** Device status color for circle markers */
function deviceColor(status: string): string {
  switch (status) {
    case 'active': return '#22c55e';
    case 'down': return '#ef4444';
    case 'maintenance': return '#f59e0b';
    default: return '#94a3b8';
  }
}

const DEFAULT_CENTER: [number, number] = [19.4326, -99.1332]; // Mexico City fallback
const DEFAULT_ZOOM = 5;

const selectStyle: React.CSSProperties = {
  padding: '0.4rem 0.65rem',
  border: '1px solid var(--input-border)',
  borderRadius: 6,
  fontSize: '0.85rem',
  color: 'var(--text-secondary)',
  background: 'var(--input-bg)',
  cursor: 'pointer',
};

// ---------------------------------------------------------------------------
// Tab 1 — Network Topology
// ---------------------------------------------------------------------------

// In edit mode, a map click places the selected device (j68 option C half B).
function PlaceClickCatcher({ enabled, onPick }: { enabled: boolean; onPick: (lat: number, lng: number) => void }) {
  useMapEvents({
    click(e) {
      if (enabled) onPick(e.latlng.lat, e.latlng.lng);
    },
  });
  return null;
}

function NetworkTopologyTab() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const qc = useQueryClient();
  const noDevices = useNoDevices();
  const [layer, setLayer] = useState<string>('');
  const [search, setSearch] = useState('');
  const [editMode, setEditMode] = useState(false);
  const [placing, setPlacing] = useState<{ id: number; name: string } | null>(null);
  const [placeErr, setPlaceErr] = useState('');
  // Drawing a link: pick two markers, then say what kind of link it is.

  const [linking, setLinking] = useState<{ a: DeviceNode | null; b: DeviceNode | null } | null>(null);
  const [linkType, setLinkType] = useState('fiber');
  const [linkCapacity, setLinkCapacity] = useState('');
  const linkMutation = useMutation({
    mutationFn: () => apiFetch('/topology/map/links', {
      method: 'POST',
      body: JSON.stringify({
        a: linking?.a?.id, b: linking?.b?.id, link_type: linkType,
        ...(linkCapacity !== '' ? { capacity_mbps: Number(linkCapacity) } : {}),
      }),
    }),
    onSuccess: () => { setLinking(null); setLinkCapacity(''); void qc.invalidateQueries({ queryKey: ['topology-network'] }); },
  });
  const unlinkMutation = useMutation({
    mutationFn: (id: number) => apiFetch(`/topology/map/links/${id}`, { method: 'DELETE' }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['topology-network'] }); },
  });
  function pickForLink(node: DeviceNode) {
    setLinking(cur => {
      if (!cur) return cur;
      if (!cur.a) return { a: node, b: null };
      if (cur.a.id === node.id) return cur;
      return { a: cur.a, b: node };
    });
  }

  const placeMutation = useMutation({
    mutationFn: async ({ id, lat, lng }: { id: number; lat: number; lng: number }) => {
      const res = await api.PATCH('/devices/{id}', {
        params: { path: { id } },
        body: { latitude: Number(lat.toFixed(7)), longitude: Number(lng.toFixed(7)) },
      });
      if ((res as { error?: unknown }).error) throw new Error('Could not save the position');
    },
    onSuccess: () => {
      setPlaceErr('');
      setPlacing(null);
      void qc.invalidateQueries({ queryKey: ['topology-network'] });
    },
    onError: (e: Error) => setPlaceErr(e.message),
  });

  const { data: graphData, isLoading } = useQuery({
    queryKey: ['topology-network', layer],
    queryFn: async () => {
      const q = layer ? { layer } : {};
      const res = await api.GET(
        '/topology/map/network' as never,
        { params: { query: q } } as never,
      );
      return (res as { data: { data: NetworkGraph } }).data?.data as NetworkGraph;
    },
  });

  // No devices and nothing drawn: the sample network, which cannot be changed.
  const isDemo = noDevices && !layer && !!graphData && (graphData.nodes ?? []).length === 0;
  const sample = useMemo(() => (isDemo ? demoGraph() as NetworkGraph : null), [isDemo]);
  const nodes = (sample ?? graphData)?.nodes ?? [];
  const edges = (sample ?? graphData)?.edges ?? [];
  const canPlace = !isDemo && can(user, 'devices.update');
  const canLink = !isDemo && can(user, 'network_links.create');
  const canUnlink = !isDemo && can(user, 'network_links.delete');

  // Filter nodes by search
  const filteredNodes = search
    ? nodes.filter(n =>
      n.name.toLowerCase().includes(search.toLowerCase()) ||
      (n.ip_address ?? '').includes(search),
    )
    : nodes;

  // Build node position map for drawing edges
  const nodePos = new Map<number | string, [number, number]>();
  for (const n of nodes) {
    if (n.latitude != null && n.longitude != null) {
      nodePos.set(n.id, [n.latitude, n.longitude]);
    }
  }

  const firstGeo = nodes.find(n => n.latitude != null && n.longitude != null);
  const center: [number, number] = firstGeo
    ? [firstGeo.latitude!, firstGeo.longitude!]
    : DEFAULT_CENTER;

  return (
    <MapPanel title={t('topologyMap.layerLinks')}>
      {isDemo && <DemoDataNote />}
      <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
        <input
          placeholder={t('topologyMap.searchDevices')}
          value={search}
          onChange={e => setSearch(e.target.value)}
          style={{ ...styles.input, flex: 1, minWidth: 180 }}
        />
        <select value={layer} onChange={e => setLayer(e.target.value)} style={selectStyle}>
          <option value="">{t('topologyMap.allLayers')}</option>
          <option value="l2">L2</option>
          <option value="l3">L3</option>
          <option value="physical">{t('topologyMap.physical')}</option>
        </select>
        {canPlace && (
          <button
            type="button"
            onClick={() => { setEditMode(m => !m); setPlacing(null); setPlaceErr(''); }}
            style={{ ...styles.input, cursor: 'pointer', fontWeight: 600, background: editMode ? 'var(--accent, #ea580c)' : undefined, color: editMode ? '#fff' : undefined }}
          >
            {editMode ? t('topologyMap.donePlacing') : t('topologyMap.editPositions')}
          </button>
        )}
        {canLink && (
          <button
            type="button"
            onClick={() => { setEditMode(false); setPlacing(null); linkMutation.reset(); setLinking(cur => (cur ? null : { a: null, b: null })); }}
            style={{ ...styles.input, cursor: 'pointer', fontWeight: 600, background: linking ? 'var(--accent, #ea580c)' : undefined, color: linking ? '#fff' : undefined }}
          >
            {linking ? t('topologyMap.linkCancel') : t('topologyMap.linkStart')}
          </button>
        )}
      </div>

      {linking && (
        <div role="group" aria-label={t('topologyMap.linkStart')} style={{ marginBottom: 10, padding: '8px 12px', border: '1px dashed var(--border-color, #9ca3af)', borderRadius: 8, fontSize: '0.85rem' }}>
          {!linking.a && <span>{t('topologyMap.linkPickFirst')}</span>}
          {linking.a && !linking.b && <span>{t('topologyMap.linkPickSecond', { name: linking.a.name })}</span>}
          {linking.a && linking.b && (
            <form
              onSubmit={e => { e.preventDefault(); linkMutation.mutate(); }}
              style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}
            >
              <strong>{t('topologyMap.linkBetween', { a: linking.a.name, b: linking.b.name })}</strong>
              <select value={linkType} onChange={e => setLinkType(e.target.value)} style={selectStyle} aria-label={t('topologyMap.linkType')}>
                {['fiber', 'wireless', 'copper', 'virtual', 'other'].map(v => <option key={v} value={v}>{t(`topologyMap.linkTypes.${v}`)}</option>)}
              </select>
              <input
                type="number" min={1} value={linkCapacity} onChange={e => setLinkCapacity(e.target.value)}
                placeholder={t('topologyMap.linkCapacity')} aria-label={t('topologyMap.linkCapacity')}
                style={{ ...styles.input, width: 150 }}
              />
              <button type="submit" disabled={linkMutation.isPending} style={{ ...styles.input, cursor: 'pointer', fontWeight: 600 }}>
                {linkMutation.isPending ? t('topologyMap.linkSaving') : t('topologyMap.linkSave')}
              </button>
              <button type="button" onClick={() => setLinking({ a: null, b: null })} style={{ ...styles.input, cursor: 'pointer' }}>{t('topologyMap.linkAgain')}</button>
            </form>
          )}
          {linkMutation.isError && <span role="alert" style={{ color: '#991b1b', marginLeft: 10 }}>{(linkMutation.error as Error).message}</span>}
        </div>
      )}

      {editMode && (
        <div style={{ marginBottom: 10, padding: '8px 12px', border: '1px dashed var(--border-color, #9ca3af)', borderRadius: 8, fontSize: '0.85rem' }}>
          {placing ? (
            <span>
              📍 {t('topologyMap.clickToPlace', { name: placing.name })}{' '}
              <button type="button" style={{ marginLeft: 8, cursor: 'pointer' }} onClick={() => setPlacing(null)}>{t('topologyMap.cancelPlacing')}</button>
            </span>
          ) : (
            <span>{t('topologyMap.pickHint')}</span>
          )}
          {placeErr && <span style={{ color: '#991b1b', marginLeft: 10 }}>{placeErr}</span>}
          {nodes.some(n => n.kind !== 'nas' && (n.latitude == null || n.longitude == null)) && (
            <div style={{ marginTop: 6, display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              <strong style={{ fontSize: '0.78rem' }}>{t('topologyMap.unpinned')}:</strong>
              {nodes.filter(n => n.kind !== 'nas' && (n.latitude == null || n.longitude == null)).map(n => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => setPlacing({ id: n.id as number, name: n.name })}
                  style={{ fontSize: '0.78rem', padding: '2px 8px', borderRadius: 6, border: '1px solid var(--border-color, #d1d5db)', cursor: 'pointer', background: placing?.id === n.id ? 'var(--accent, #ea580c)' : 'transparent', color: placing?.id === n.id ? '#fff' : 'inherit' }}
                >
                  {n.name}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {isLoading && <p>{t('topologyMap.loading')}</p>}

      <SharedMap center={center} zoom={isDemo ? 11 : DEFAULT_ZOOM} bounds={[...nodePos.values()]} located={Boolean(firstGeo)} height={500}>
        <PlaceClickCatcher
          enabled={editMode && placing !== null}
          onPick={(lat, lng) => { if (placing) placeMutation.mutate({ id: placing.id, lat, lng }); }}
        />

        {edges.map(edge => {
          const posA = nodePos.get(edge.source);
          const posB = nodePos.get(edge.target);
          if (!posA || !posB) return null;
          return (
            <Polyline
              key={edge.id}
              positions={[posA, posB]}
              color={utilizationColor(edge.utilization)}
              weight={2}
            >
              <Tooltip>
                {edge.medium}
                {edge.bandwidth_mbps ? ` | ${edge.bandwidth_mbps} Mbps` : ` | ${t('topologyMap.unknownBw')}`}
                {edge.utilization !== null ? ` | ${edge.utilization}%` : ''}
              </Tooltip>
              {canUnlink && !linking && !editMode && (
                <Popup>
                  <button type="button" onClick={() => unlinkMutation.mutate(edge.id)} disabled={unlinkMutation.isPending} style={{ cursor: 'pointer' }}>
                    {t('topologyMap.linkRemove')}
                  </button>
                </Popup>
              )}
            </Polyline>
          );
        })}

        {filteredNodes
          .filter(n => n.latitude != null && n.longitude != null)
          .map(node => (
            <CircleMarker
              key={node.id}
              center={[node.latitude!, node.longitude!]}
              radius={placing?.id === node.id || linking?.a?.id === node.id || linking?.b?.id === node.id ? 9 : node.kind === 'nas' ? 8 : 6}
              color={placing?.id === node.id ? '#ea580c' : node.kind === 'nas' ? '#2563eb' : deviceColor(node.status)}
              fillColor={placing?.id === node.id ? '#ea580c' : deviceColor(node.status)}
              fillOpacity={0.8}
              weight={node.kind === 'nas' ? 3 : 2}
              // A NAS sits at its site: it is moved by moving the site, not from here.
              eventHandlers={linking
                ? { click: () => pickForLink(node) }
                : editMode && node.kind !== 'nas' ? { click: () => setPlacing({ id: node.id as number, name: node.name }) } : undefined}
            >
              {!editMode && !linking && (
                <Popup>
                  <strong>{node.name}</strong><br />
                  {node.kind === 'nas' ? t('topologyMap.nasAt', { vendor: node.role, site: node.site_name ?? '' }) : `${node.type} / ${node.role}`}<br />
                  {node.ip_address && <>{node.ip_address}<br /></>}
                  {t('topologyMap.status')}: {node.status}
                </Popup>
              )}
              {(editMode || linking) && <Tooltip>{node.name}</Tooltip>}
            </CircleMarker>
          ))}
      </SharedMap>

      {(graphData?.nas_without_location?.length ?? 0) > 0 && (
        <p role="note" style={{ margin: '8px 0 0', fontSize: 12, color: 'var(--text-secondary)' }}>
          {t('topologyMap.nasNotShown', { names: (graphData?.nas_without_location ?? []).map(n => n.name).join(', ') })}
        </p>
      )}

      <div style={{ marginTop: 8, fontSize: 12, color: '#64748b', display: 'flex', gap: 16 }}>
        <span style={{ color: '#22c55e' }}>&#9632; {t('topologyMap.legendGreen')}</span>
        <span style={{ color: '#2563eb' }}>&#9711; {t('topologyMap.legendNas')}</span>
        <span style={{ color: '#f59e0b' }}>&#9632; {t('topologyMap.legendAmber')}</span>
        <span style={{ color: '#ef4444' }}>&#9632; {t('topologyMap.legendRed')}</span>
        <span style={{ color: '#94a3b8' }}>&#9632; {t('topologyMap.legendGray')}</span>
      </div>
      {!isDemo && can(user, 'network_links.view') && <NetworkLinksTable />}
    </MapPanel>
  );
}

// ---------------------------------------------------------------------------
// Tab 2 — Geographic Map
// ---------------------------------------------------------------------------

function GeographicMapTab() {
  const { t } = useTranslation();

  const { data: liveCustomers } = useQuery({
    queryKey: ['topology-customers'],
    queryFn: async () => {
      const res = await api.GET('/topology/map/customers', {});
      return (res.data as { data: CustomerLocation[] })?.data ?? [];
    },
  });

  const { data: liveInfra } = useQuery({
    queryKey: ['topology-infrastructure-pins'],
    queryFn: async () => {
      const res = await api.GET('/topology/map/infrastructure', {});
      return (res.data as { data: { infrastructure: InfraPin[]; sites: InfraPin[] } })?.data;
    },
  });

  const { data: liveFiber } = useQuery({
    queryKey: ['topology-fiber-routes'],
    queryFn: async () => {
      const res = await api.GET('/topology/map/fiber-routes', {});
      return (res.data as { data: FiberRoute[] })?.data ?? [];
    },
  });

  // No devices, and no customer or site placed yet: the sample network.
  const isDemo = useNoDevices() && !!liveCustomers && !!liveInfra && liveCustomers.length === 0
    && (liveInfra.infrastructure ?? []).length === 0 && (liveInfra.sites ?? []).length === 0;
  const customers: CustomerLocation[] | undefined = isDemo ? DEMO_CUSTOMERS : liveCustomers;
  const infraData: { infrastructure: InfraPin[]; sites: InfraPin[] } | undefined = isDemo ? DEMO_INFRASTRUCTURE : liveInfra;
  const fiberData: FiberRoute[] | undefined = isDemo ? DEMO_FIBER : liveFiber;

  const infraPins: InfraPin[] = [
    ...(infraData?.infrastructure ?? []),
    ...(infraData?.sites ?? []),
  ];

  const firstCustomer = (customers ?? []).find(c => c.latitude && c.longitude);
  const firstInfra = infraPins.find(p => p.latitude && p.longitude);
  const center: [number, number] =
    firstCustomer
      ? [firstCustomer.latitude, firstCustomer.longitude]
      : firstInfra
        ? [firstInfra.latitude, firstInfra.longitude]
        : DEFAULT_CENTER;

  const places: Array<[number, number]> = [...(customers ?? []), ...infraPins]
    .filter(p => p.latitude && p.longitude).map(p => [p.latitude, p.longitude]);

  return (
    <MapPanel title={t('topologyMap.layerCustomers')}>
      {isDemo && <DemoDataNote />}
      <SharedMap center={center} zoom={isDemo ? 11 : DEFAULT_ZOOM} bounds={places} located={Boolean(firstCustomer || firstInfra)} height={520}>

        {(customers ?? []).map(c => (
          <CircleMarker
            key={`c-${c.id}`}
            center={[c.latitude, c.longitude]}
            radius={4}
            color="#3b82f6"
            fillColor="#3b82f6"
            fillOpacity={0.7}
          >
            <Popup>
              <strong>{c.name}</strong><br />
              {c.address && <>{c.address}<br /></>}
              {t('topologyMap.status')}: {c.status}
            </Popup>
          </CircleMarker>
        ))}

        {infraPins.map((pin, idx) => (
          <CircleMarker
            key={`i-${pin.id}-${idx}`}
            center={[pin.latitude, pin.longitude]}
            radius={7}
            color="#8b5cf6"
            fillColor="#8b5cf6"
            fillOpacity={0.8}
          >
            <Popup>
              <strong>{pin.name}</strong><br />
              {t('topologyMap.type')}: {pin.type}
              {pin.address && <><br />{pin.address}</>}
            </Popup>
          </CircleMarker>
        ))}

        {(fiberData ?? []).flatMap(route =>
          route.segments
            .filter(seg => seg.coordinates != null)
            .map(seg => {
              let coords: [number, number][] = [];
              try {
                const raw = typeof seg.coordinates === 'string'
                  ? JSON.parse(seg.coordinates)
                  : seg.coordinates;
                if (Array.isArray(raw)) {
                  coords = (raw as Array<[number, number]>).map(([lng, lat]) => [lat, lng]);
                }
              } catch {
                // skip
              }
              return coords.length > 1 ? (
                <Polyline key={`fr-${seg.id}`} positions={coords} color="#f97316" weight={2}>
                  <Tooltip>{route.name}</Tooltip>
                </Polyline>
              ) : null;
            }),
        )}
      </SharedMap>

      <div style={{ marginTop: 8, fontSize: 12, color: '#64748b', display: 'flex', gap: 16 }}>
        <span style={{ color: '#3b82f6' }}>&#9632; {t('topologyMap.customers')}</span>
        <span style={{ color: '#8b5cf6' }}>&#9632; {t('topologyMap.infrastructure')}</span>
        <span style={{ color: '#f97316' }}>&#9632; {t('topologyMap.fiberRoutes')}</span>
      </div>
    </MapPanel>
  );
}

// ---------------------------------------------------------------------------
// Tab 3 — Dependency Analysis
// ---------------------------------------------------------------------------

function DependencyTab() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { user } = useAuth();
  // Only topology.dependency_manage may add edges; others would get a 403.
  const [deviceId, setDeviceId] = useState('');
  const [analysisType, setAnalysisType] = useState<'impact' | 'cascade'>('impact');
  const [liveResult, setAnalysisResult] = useState<ImpactAnalysis | null>(null);
  const [analysisLoading, setAnalysisLoading] = useState(false);
  const [newEdge, setNewEdge] = useState({ parent_device_id: '', child_device_id: '', dependency_type: 'network' });
  const [edgeMsg, setEdgeMsg] = useState('');

  const { data: liveDualHomed } = useQuery({
    queryKey: ['topology-dual-homed'],
    queryFn: async () => {
      const res = await api.GET('/topology/map/dual-homed', {});
      return (res.data as { data: Array<DeviceNode & { upstream_link_count?: number }> })?.data ?? [];
    },
  });
  // No devices: one worked example on the sample network, with nothing to run or add.
  const isDemo = useNoDevices() && !!liveDualHomed && liveDualHomed.length === 0;
  const dualHomed: Array<DeviceNode & { upstream_link_count?: number }> | undefined = isDemo ? DEMO_DUAL_HOMED : liveDualHomed;
  const analysisResult: ImpactAnalysis | null = isDemo ? DEMO_IMPACT : liveResult;
  const canManageDependencies = !isDemo && can(user, 'topology.dependency_manage');

  async function runAnalysis() {
    if (!deviceId) return;
    setAnalysisLoading(true);
    try {
      const params = { params: { path: { deviceId: Number(deviceId) } } };
      const res = analysisType === 'impact'
        ? await api.GET('/topology/map/impact/{deviceId}', params)
        : await api.GET('/topology/map/cascade/{deviceId}', params);
      setAnalysisResult((res.data as { data: ImpactAnalysis })?.data ?? null);
    } catch {
      setAnalysisResult(null);
    } finally {
      setAnalysisLoading(false);
    }
  }

  const createEdgeMut = useMutation({
    mutationFn: async (body: typeof newEdge) => {
      // openapi-fetch resolves with { error } instead of throwing, so a 403
      // or 422 used to be reported as "edge created" (FE2-09).
      const { error } = await api.POST('/topology/dependencies', {
        body: {
          parent_device_id: Number(body.parent_device_id),
          child_device_id: Number(body.child_device_id),
          dependency_type: body.dependency_type,
        },
      }) as { error?: unknown };
      if (error) throw new Error(parseApiError(error, t('topologyMap.edgeError')));
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['topology-dual-homed'] });
      setEdgeMsg(t('topologyMap.edgeCreated'));
      setNewEdge({ parent_device_id: '', child_device_id: '', dependency_type: 'network' });
    },
    onError: (e: Error) => { setEdgeMsg(e.message); },
  });

  return (
    <>
    {isDemo && <DemoDataNote />}
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
      <div>
        <h3 style={{ margin: '0 0 8px', fontSize: 14 }}>{t('topologyMap.impactAnalysis')}</h3>
        <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
          <input
            placeholder={t('topologyMap.deviceIdPlaceholder')}
            value={deviceId}
            onChange={e => setDeviceId(e.target.value)}
            disabled={isDemo}
            style={{ ...styles.input, flex: 1 }}
          />
          <select
            value={analysisType}
            onChange={e => setAnalysisType(e.target.value as 'impact' | 'cascade')}
            style={selectStyle}
          >
            <option value="impact">{t('topologyMap.impact')}</option>
            <option value="cascade">{t('topologyMap.cascade')}</option>
          </select>
          <button
            onClick={() => { void runAnalysis(); }}
            disabled={isDemo || !deviceId || analysisLoading}
            style={styles.primaryButton}
          >
            {analysisLoading ? t('topologyMap.analyzing') : t('topologyMap.analyze')}
          </button>
        </div>

        {analysisResult && (
          <div>
            {analysisResult.device && (
              <p style={{ margin: '4px 0', fontWeight: 600 }}>
                {t('topologyMap.device')}: {analysisResult.device.name}
              </p>
            )}
            <p style={{ margin: '4px 0', color: '#64748b', fontSize: 13 }}>
              {analysisType === 'impact'
                ? t('topologyMap.impactedCount', { count: analysisResult.edge_count })
                : t('topologyMap.chainLength', { count: analysisResult.impacted?.length ?? 0 })}
            </p>
            {(analysisResult.impacted ?? []).length > 0 && (
              <ul style={{ margin: '4px 0', paddingLeft: 16, fontSize: 13 }}>
                {(analysisResult.impacted ?? []).slice(0, 10).map(d => (
                  <li key={d.id} style={{ color: d.status === 'active' ? '#22c55e' : '#ef4444' }}>
                    {d.name} ({d.type})
                    {d.is_redundant && <span style={{ color: '#f59e0b' }}> &#9889;</span>}
                  </li>
                ))}
                {(analysisResult.impacted ?? []).length > 10 && (
                  <li>+{(analysisResult.impacted ?? []).length - 10} {t('topologyMap.more')}</li>
                )}
              </ul>
            )}
          </div>
        )}
      </div>

      <div>
        {canManageDependencies && (<>
        <h3 style={{ margin: '0 0 8px', fontSize: 14 }}>{t('topologyMap.addDependency')}</h3>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <input
            placeholder={t('topologyMap.parentDeviceId')}
            value={newEdge.parent_device_id}
            onChange={e => setNewEdge(p => ({ ...p, parent_device_id: e.target.value }))}
            style={styles.input}
          />
          <input
            placeholder={t('topologyMap.childDeviceId')}
            value={newEdge.child_device_id}
            onChange={e => setNewEdge(p => ({ ...p, child_device_id: e.target.value }))}
            style={styles.input}
          />
          <select
            value={newEdge.dependency_type}
            onChange={e => setNewEdge(p => ({ ...p, dependency_type: e.target.value }))}
            style={selectStyle}
          >
            <option value="network">{t('topologyMap.depNetwork')}</option>
            <option value="power">{t('topologyMap.depPower')}</option>
            <option value="management">{t('topologyMap.depManagement')}</option>
            <option value="other">{t('topologyMap.depOther')}</option>
          </select>
          <button
            onClick={() => createEdgeMut.mutate(newEdge)}
            disabled={!newEdge.parent_device_id || !newEdge.child_device_id || createEdgeMut.isPending}
            style={styles.primaryButton}
          >
            {createEdgeMut.isPending ? t('topologyMap.saving') : t('topologyMap.addEdge')}
          </button>
          {edgeMsg && (
            <p role={createEdgeMut.isError ? 'alert' : undefined} style={{ fontSize: 13, color: createEdgeMut.isError ? '#dc2626' : '#22c55e' }}>
              {edgeMsg}
            </p>
          )}
        </div>
        </>)}

        <h3 style={{ margin: '16px 0 8px', fontSize: 14 }}>{t('topologyMap.dualHomed')}</h3>
        {(dualHomed ?? []).length === 0
          ? <p style={{ color: '#64748b', fontSize: 13 }}>{t('topologyMap.noDualHomed')}</p>
          : (
            <ul style={{ margin: 0, paddingLeft: 16, fontSize: 13 }}>
              {(dualHomed ?? []).map(d => (
                <li key={d.id}>
                  {d.name} ({d.type}) — {t('topologyMap.uplinks')}: {d.upstream_link_count ?? 2}
                </li>
              ))}
            </ul>
          )}
      </div>
    </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// Root page
// ---------------------------------------------------------------------------

const TABS = ['tree', 'map', 'incidents', 'fabric', 'dependency'] as const;
type Tab = typeof TABS[number];
const OPENS_ON_FABRIC: Tab[] = ['fabric', ...TABS.filter(tab => tab !== 'fabric')];
const LAYERS = ['tree', 'links', 'customers'] as const;
type Layer = typeof LAYERS[number];

// One map; the equipment tree, the links and the customers are layers of it.
function MapTab() {
  const { t } = useTranslation();
  const [on, setOn] = useState<Record<Layer, boolean>>({ tree: true, links: false, customers: false });
  const [panels, setPanels] = useState<HTMLElement | null>(null);
  const [views, setViews] = useState<Record<string, LayerView>>({});
  const report = useCallback((layer: string, view: LayerView | null) => setViews(cur => {
    const next = { ...cur };
    if (view) next[layer] = view; else delete next[layer];
    return next;
  }), []);
  const label: Record<Layer, string> = { tree: t('topologyMap.layerTree'), links: t('topologyMap.layerLinks'), customers: t('topologyMap.layerCustomers') };
  return (
    <div>
      <fieldset style={{ border: 'none', padding: 0, margin: '0 0 10px', display: 'flex', gap: 16, flexWrap: 'wrap' }}>
        <legend style={{ float: 'left', marginRight: 12, fontWeight: 600 }}>{t('topologyMap.layersLabel')}</legend>
        {LAYERS.map(layer => (
          <label key={layer} style={{ display: 'inline-flex', gap: 6, alignItems: 'center', cursor: 'pointer' }}>
            <input type="checkbox" checked={on[layer]} onChange={e => setOn(cur => ({ ...cur, [layer]: e.target.checked }))} />
            {label[layer]}
          </label>
        ))}
      </fieldset>
      <MapPanelsContext.Provider value={panels}>
        <MapContainer center={DEFAULT_CENTER} zoom={DEFAULT_ZOOM} style={{ height: 540, borderRadius: 8 }}>
          <MapTiles />
          <FitLayers views={views} />
          <MapViewContext.Provider value={report}>
            {on.tree && <NetworkMapTab />}
            {on.links && <NetworkTopologyTab />}
            {on.customers && <GeographicMapTab />}
          </MapViewContext.Provider>
        </MapContainer>
      </MapPanelsContext.Provider>
      <div ref={setPanels} />
    </div>
  );
}

export function TopologyMapPage() {
  const { t } = useTranslation();
  // 'fabric' stays the tab the page opens on; the open tab is in the address.
  const [activeTab, setActiveTab] = useTabParam<Tab>(OPENS_ON_FABRIC);

  const tabs: Array<{ id: Tab; label: string }> = [
    { id: 'tree', label: t('topologyMap.tabTree') },
    { id: 'map', label: t('topologyMap.tabMap') },
    { id: 'incidents', label: t('topologyMap.tabIncidents') },
    { id: 'fabric', label: t('topologyMap.tabFabric') },
    { id: 'dependency', label: t('topologyMap.tabDependency') },
  ];

  return (
    <div style={styles.page}>
      <h1 style={styles.pageTitle}>{t('topologyMap.title')}</h1>

      <div style={{ display: 'flex', gap: 0, borderBottom: '2px solid #e2e8f0', marginBottom: 16 }}>
        {tabs.map(tab => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            style={{
              padding: '8px 20px',
              background: 'none',
              border: 'none',
              borderBottom: activeTab === tab.id ? '2px solid #3b82f6' : '2px solid transparent',
              fontWeight: activeTab === tab.id ? 600 : 400,
              color: activeTab === tab.id ? '#3b82f6' : '#64748b',
              cursor: 'pointer',
              marginBottom: -2,
            }}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {activeTab === 'tree' && <NetworkTreeTab />}
      {activeTab === 'map' && <MapTab />}
      {activeTab === 'incidents' && <IncidentsTab />}
      {activeTab === 'fabric' && <NetworkFabricTab />}
      {activeTab === 'dependency' && <DependencyTab />}
    </div>
  );
}
