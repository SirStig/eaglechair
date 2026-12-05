import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { AdminAuthProvider } from '../../../contexts/AdminAuthContext';
import { useAuthStore } from '../../../store/authStore';
import AdminEditLink from './AdminEditLink';

const renderLink = (ui) => render(
  <MemoryRouter>
    <AdminAuthProvider>{ui}</AdminAuthProvider>
  </MemoryRouter>
);

const link = <AdminEditLink to="/admin/catalog?edit=9" label="Edit Product" />;

afterEach(() => {
  cleanup();
  useAuthStore.setState({ user: null, isInitializing: true });
});

describe('AdminEditLink', () => {
  it('shows a same-tab edit link to a verified admin', () => {
    useAuthStore.setState({
      user: { id: 1, username: 'ada', type: 'admin', role: 'admin' },
      isInitializing: false,
    });
    renderLink(link);
    const anchor = screen.getByRole('link', { name: 'Edit Product' });
    expect(anchor.getAttribute('href')).toBe('/admin/catalog?edit=9');
    expect(anchor.hasAttribute('target')).toBe(false);
  });

  it('stays hidden for company users, logged-out visitors, and an unverified session', () => {
    useAuthStore.setState({
      user: { id: 2, email: 'buyer@example.com', type: 'company', role: 'company' },
      isInitializing: false,
    });
    const { unmount } = renderLink(link);
    expect(screen.queryByRole('link', { name: 'Edit Product' })).toBeNull();
    unmount();

    useAuthStore.setState({ user: null, isInitializing: false });
    renderLink(link);
    expect(screen.queryByRole('link', { name: 'Edit Product' })).toBeNull();
    cleanup();

    useAuthStore.setState({
      user: { id: 1, username: 'ada', type: 'admin', role: 'admin' },
      isInitializing: true,
    });
    renderLink(link);
    expect(screen.queryByRole('link', { name: 'Edit Product' })).toBeNull();
  });

  it('renders nothing without a destination', () => {
    useAuthStore.setState({
      user: { id: 1, username: 'ada', type: 'admin', role: 'admin' },
      isInitializing: false,
    });
    const { container } = renderLink(<AdminEditLink to="" label="Edit Product" />);
    expect(container.querySelector('a')).toBeNull();
  });
});
