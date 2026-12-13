import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render } from '@testing-library/react';

type Point = [number, number];
// A stand-in map that remembers what it was last fitted to.
const map = vi.hoisted(() => {
  const state = { inView: [] as string[] };
  return {
    state,
    setView: vi.fn((point: [number, number]) => { state.inView = [point.join(',')]; }),
    fitBounds: vi.fn((points: [number, number][]) => { state.inView = points.map(p => p.join(',')); }),
    getBounds: () => ({ contains: (point: [number, number]) => state.inView.includes(point.join(',')) }),
  };
});
vi.mock('react-leaflet', () => ({ useMap: () => map }));

import { FitLayers } from '../topology/sharedMap';

const near: Point = [19.43, -99.13];
const near2: Point = [19.44, -99.14];
const far: Point = [19.52, -99.05];
const fits = () => map.fitBounds.mock.calls.length + map.setView.mock.calls.length;

describe('FitLayers', () => {
  beforeEach(() => { map.setView.mockClear(); map.fitBounds.mockClear(); map.state.inView = []; });

  it('widens when a layer that is already on gets a place outside the view', () => {
    // A layer loads its places in more than one request: the second batch
    // used to be ignored, leaving the map on the first.
    const { rerender } = render(<FitLayers views={{ a: { key: '', points: [near, near2] } }} />);
    expect(map.fitBounds).toHaveBeenLastCalledWith([near, near2], expect.anything());
    rerender(<FitLayers views={{ a: { key: '', points: [near, near2, far] } }} />);
    expect(map.fitBounds).toHaveBeenLastCalledWith([near, near2, far], expect.anything());
  });

  it('leaves the zoom alone when a place is added inside the view or moved', () => {
    const { rerender } = render(<FitLayers views={{ a: { key: '', points: [near, far] } }} />);
    map.state.inView.push(near2.join(','));
    rerender(<FitLayers views={{ a: { key: '', points: [near, far, near2] } }} />);
    rerender(<FitLayers views={{ a: { key: '', points: [near2, far, near] } }} />);
    expect(fits()).toBe(1);
  });

  it('refits when a layer is switched on or off', () => {
    const { rerender } = render(<FitLayers views={{ a: { key: '', points: [near, near2, far] } }} />);
    rerender(<FitLayers views={{ a: { key: '', points: [near, near2, far] }, b: { key: '', points: [near] } }} />);
    rerender(<FitLayers views={{ b: { key: '', points: [near] } }} />);
    expect(fits()).toBe(3);
    expect(map.setView).toHaveBeenLastCalledWith(near, 15);
  });
});
