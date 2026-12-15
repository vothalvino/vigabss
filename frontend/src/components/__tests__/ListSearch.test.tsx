import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { ListSearch } from '../ListSearch';

afterEach(() => vi.useRealTimers());

describe('ListSearch', () => {
  it('hands over the trimmed term once typing pauses, not on every key', () => {
    vi.useFakeTimers();
    const onSearch = vi.fn();
    render(<ListSearch onSearch={onSearch} placeholder="Search tickets" />);
    const box = screen.getByRole('searchbox', { name: 'Search tickets' });
    fireEvent.change(box, { target: { value: 'slo' } });
    fireEvent.change(box, { target: { value: ' slow link ' } });
    expect(onSearch).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(300); });
    expect(onSearch).toHaveBeenCalledTimes(1);
    expect(onSearch).toHaveBeenCalledWith('slow link');
  });

  it('clears the search', () => {
    vi.useFakeTimers();
    const onSearch = vi.fn();
    render(<ListSearch onSearch={onSearch} placeholder="Search tickets" />);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'abc' } });
    act(() => { vi.advanceTimersByTime(300); });
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    act(() => { vi.advanceTimersByTime(300); });
    expect(onSearch).toHaveBeenLastCalledWith('');
  });
});
