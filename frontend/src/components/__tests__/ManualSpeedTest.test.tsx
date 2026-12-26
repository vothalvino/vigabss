import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { ManualSpeedNote, ManualSpeedTest } from '../ManualSpeedTest';
import { ManualSpeedReviews } from '../ManualSpeedReviews';
import { WarningCenter } from '../WarningCenter';

const mockApiFetch = vi.fn();
vi.mock('@/api/apiFetch', () => ({
  apiFetch: (...args: unknown[]) => mockApiFetch(...args),
  apiUrl: (path: string) => `/api/v1${path}`,
}));
vi.mock('@/api/client', () => ({ authedFetch: vi.fn() }));
vi.mock('../cashierReminderData', () => ({
  useMyCashier: () => ({ data: null }), useCashierAttention: () => ({ data: null }), useReceivedCash: () => ({ data: null }),
}));
let user: Record<string, unknown>;
vi.mock('@/auth/AuthContext', () => ({ useAuth: () => ({ user, refresh: vi.fn() }) }));

const REVIEW = {
  id: 55, client_id: 77, contract_id: 33, work_order_id: 13, download_mbps: '95.000', upload_mbps: '48.500', latency_ms: null,
  tested_at: '2026-12-01T16:00:00Z', manual_reason: 'The router would not start a session', manual_attachment_id: 4,
  review_status: 'pending', review_work_order_id: null, client_name: 'Test Client', entered_by_name: 'Test Technician',
};

const wrap = (node: React.ReactNode, path = '/payments') => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={[path]}>{node}</MemoryRouter>
  </QueryClientProvider>,
);
const type = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  mockApiFetch.mockReset();
  user = { id: 1, organization_id: 1, email_verified_at: '2026-01-01T00:00:00.000Z', permissions: ['speed_tests.approve'] };
});

describe('ManualSpeedTest', () => {
  it('stays a single button until it is asked for', () => {
    render(<ManualSpeedTest workOrderId={13} onSaved={vi.fn()} />);
    expect(screen.queryByTestId('manual-speed-form')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Enter the result by hand' }));
    expect(screen.getByTestId('manual-speed-form')).toBeInTheDocument();
  });

  it('asks for both speeds and a reason before sending anything', () => {
    render(<ManualSpeedTest workOrderId={13} onSaved={vi.fn()} />);
    fireEvent.click(screen.getByTestId('manual-speed-open'));
    fireEvent.click(screen.getByRole('button', { name: 'Save manual result' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/download and upload/);
    type(/Download/, '95'); type(/Upload/, '48.5');
    fireEvent.click(screen.getByRole('button', { name: 'Save manual result' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/why the test line was not used/);
    expect(mockApiFetch).not.toHaveBeenCalled();
  });

  it('uploads the screenshot first and sends its id with the result', async () => {
    mockApiFetch.mockResolvedValueOnce({ data: { id: 4 } }).mockResolvedValueOnce({ data: {} });
    const onSaved = vi.fn();
    render(<ManualSpeedTest workOrderId={13} onSaved={onSaved} />);
    fireEvent.click(screen.getByTestId('manual-speed-open'));
    type(/Download/, '95'); type(/Upload/, '48.5'); type(/Why was/, 'The router would not start a session');
    fireEvent.change(screen.getByLabelText(/Screenshot/), { target: { files: [new File(['x'], 'test.png', { type: 'image/png' })] } });
    fireEvent.click(screen.getByRole('button', { name: 'Save manual result' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(mockApiFetch.mock.calls[0][0]).toBe('/work-orders/13/attachments');
    expect(mockApiFetch.mock.calls[1][0]).toBe('/work-orders/13/commissioning-test/manual');
    expect(JSON.parse(mockApiFetch.mock.calls[1][1].body)).toEqual({
      download_mbps: 95, upload_mbps: 48.5, reason: 'The router would not start a session', attachment_id: 4,
    });
  });

  it('shows the server\'s refusal and keeps the form', async () => {
    mockApiFetch.mockRejectedValue(new Error('Turn the test line off before typing a result in by hand'));
    render(<ManualSpeedTest workOrderId={13} onSaved={vi.fn()} />);
    fireEvent.click(screen.getByTestId('manual-speed-open'));
    type(/Download/, '95'); type(/Upload/, '48.5'); type(/Why was/, 'No session on site');
    fireEvent.click(screen.getByRole('button', { name: 'Save manual result' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Turn the test line off/);
    expect(screen.getByTestId('manual-speed-form')).toBeInTheDocument();
  });

  it('marks a manual result and says nothing about a measured one', () => {
    const { rerender } = render(<ManualSpeedNote entryMethod="measured" reviewStatus={null} />);
    expect(screen.queryByTestId('manual-speed-note')).not.toBeInTheDocument();
    rerender(<ManualSpeedNote entryMethod="manual" reviewStatus="pending" />);
    expect(screen.getByTestId('manual-speed-note')).toHaveTextContent(/Waiting for a review/);
    rerender(<ManualSpeedNote entryMethod="manual" reviewStatus="approved" />);
    expect(screen.getByTestId('manual-speed-note')).toHaveTextContent(/approved/);
  });
});

describe('ManualSpeedReviews', () => {
  it('renders nothing when there is nothing to review', async () => {
    mockApiFetch.mockResolvedValue({ data: [] });
    const { container } = wrap(<ManualSpeedReviews />);
    await waitFor(() => expect(mockApiFetch).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it('does not ask for people who may not review', () => {
    user.permissions = ['speed_tests.view'];
    wrap(<ManualSpeedReviews />);
    expect(mockApiFetch).not.toHaveBeenCalled();
  });

  it('lists a waiting result with its reason and screenshot, and approves it', async () => {
    mockApiFetch.mockResolvedValue({ data: [REVIEW] });
    wrap(<ManualSpeedReviews />);
    const item = await screen.findByTestId('manual-speed-review-55');
    expect(item).toHaveTextContent('95 Mbps down, 48.5 Mbps up');
    expect(item).toHaveTextContent('The router would not start a session');
    expect(item).toHaveTextContent('Entered by Test Technician');
    expect(screen.getByRole('link', { name: 'View screenshot' })).toHaveAttribute('href', '/api/v1/work-orders/13/attachments/4/download');
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(mockApiFetch).toHaveBeenCalledWith('/speed-tests/55/manual-review/approve', { method: 'POST' }));
  });

  it('offers no approval to the person who typed the result in, who may still ask for a measured test', async () => {
    mockApiFetch.mockResolvedValue({ data: [{ ...REVIEW, entered_by_me: 1 }] });
    wrap(<ManualSpeedReviews />);
    expect(await screen.findByText('You typed in this result, so someone else has to approve it.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ask for a measured test' })).toBeInTheDocument();
  });

  it('rejecting asks for a measured test; a rejected one can only be approved', async () => {
    mockApiFetch.mockResolvedValue({ data: [REVIEW, { ...REVIEW, id: 56, review_status: 'rejected', review_work_order_id: 901 }] });
    wrap(<ManualSpeedReviews />);
    const rejected = await screen.findByTestId('manual-speed-review-56');
    expect(rejected).toHaveTextContent('Work order #901');
    expect(screen.getAllByRole('button', { name: 'Ask for a measured test' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Ask for a measured test' }));
    await waitFor(() => expect(mockApiFetch).toHaveBeenCalledWith('/speed-tests/55/manual-review/reject', { method: 'POST' }));
  });
});

describe('manual speed tests under the warning icon', () => {
  it('is urgent while a result waits, and links to the review', async () => {
    mockApiFetch.mockResolvedValue({ data: [REVIEW, { ...REVIEW, id: 56, review_status: 'rejected', review_work_order_id: 901 }] });
    wrap(<WarningCenter />);
    const icon = await screen.findByRole('button', { name: /2 warnings/ });
    expect(icon).toHaveClass('warning-btn--urgent');
    fireEvent.click(icon);
    expect(screen.getByTestId('warning-manual-speed-tests')).toHaveTextContent('1 installation speed test was typed in by hand');
    expect(screen.getByTestId('warning-manual-speed-retests')).toHaveTextContent('waits for its measured test');
    expect(screen.getAllByRole('link', { name: 'Review' })[0]).toHaveAttribute('href', '/speed-tests');
  });

  it('shows nothing to people who may not review', () => {
    user.permissions = [];
    wrap(<WarningCenter />);
    expect(screen.queryByRole('button', { name: /warning/ })).not.toBeInTheDocument();
    expect(mockApiFetch).not.toHaveBeenCalled();
  });
});
