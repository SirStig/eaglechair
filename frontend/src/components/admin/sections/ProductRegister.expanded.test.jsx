import { StrictMode } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { ToastProvider } from '../../../contexts/ToastContext';

vi.mock('../../../services/catalogToolsService', () => ({
  getRegister: vi.fn(),
  updateProduct: vi.fn(),
  updateVariation: vi.fn(),
  downloadProductIndex: vi.fn(),
  downloadProductsExcel: vi.fn(),
}));

vi.mock('../../../config/apiClient', () => ({
  default: {
    get: vi.fn(() => Promise.resolve([])),
  },
}));

import { getRegister } from '../../../services/catalogToolsService';
import ProductRegister from './ProductRegister';

const register = {
  products: [
    {
      id: 7,
      model_number: '5242',
      model_suffix: '',
      name: 'Side Chair',
      is_active: true,
      family_name: 'Lobo',
      family_ids: [],
      category_ids: [],
      subcategory_ids: [],
      parent_category_name: '',
      category_name: '',
      default_image: null,
      issues: [],
      variations: [
        {
          id: 41,
          sku: '5242-WAL',
          name: 'Walnut',
          default_image: null,
          is_available: true,
          stock_status: 'Made to Order',
          finish: 'Walnut',
          upholstery: null,
          color: null,
        },
      ],
    },
  ],
  families: [],
  issue_labels: { no_photo: 'No photo' },
};

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname}{location.search}</div>;
}

function renderRegister() {
  return render(
    <StrictMode>
      <MemoryRouter initialEntries={['/admin/register']}>
        <ToastProvider>
          <LocationProbe />
          <ProductRegister />
        </ToastProvider>
      </MemoryRouter>
    </StrictMode>
  );
}

beforeEach(() => {
  getRegister.mockResolvedValue(register);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('ProductRegister row selection', () => {
  it('stays selected after one checkbox click and a row click does not clear it', async () => {
    renderRegister();
    const box = await screen.findByRole('checkbox', { name: 'Select 5242' });
    fireEvent.click(box);
    expect(box.checked).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(box.checked).toBe(true);
    expect(screen.getByTestId('location').textContent).toBe('/admin/register');

    fireEvent.click(screen.getByText('Lobo'));
    expect(box.checked).toBe(true);
  });
});

describe('ProductRegister variation chevron', () => {
  it('keeps the variation row open after one click and does not navigate', async () => {
    renderRegister();
    const chevron = await screen.findByRole('button', { name: '1' });
    fireEvent.click(chevron.querySelector('svg'));
    expect(screen.getByText('5242-WAL')).toBeTruthy();
    expect(screen.getByTestId('location').textContent).toBe('/admin/register');
  });

  it('closes the variation row only on a second click', async () => {
    renderRegister();
    const chevron = await screen.findByRole('button', { name: '1' });
    fireEvent.click(chevron);
    expect(screen.getByText('5242-WAL')).toBeTruthy();
    fireEvent.click(chevron);
    expect(screen.queryByText('5242-WAL')).toBeNull();
    expect(screen.getByTestId('location').textContent).toBe('/admin/register');
  });
});
