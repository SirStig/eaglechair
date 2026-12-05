import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Armchair, EyeOff, FolderTree, Layers, Plus, Search, Star } from 'lucide-react';
import Card from '../../../ui/Card';
import Button from '../../../ui/Button';
import Modal from '../../../ui/Modal';
import apiClient from '../../../../config/apiClient';
import { AdminPage, AdminPageHeader } from '../../ui/AdminPage';
import BulkActionBar from '../../bulk/BulkActionBar';
import { RowCheckbox, SelectAllCheckbox } from '../../bulk/SelectCheckbox';
import { useToast } from '../../../../contexts/ToastContext';
import { useUrlState } from '../../../../hooks/useUrlState';
import useBulkSelection, { useExclusiveSelections } from '../../../../hooks/useBulkSelection';
import { apiErrorText } from '../../formFeedback';
import { resolveImageUrl } from '../../../../utils/apiHelpers';
import ResponsiveImage from '../../../ui/ResponsiveImage';
import { barstoolAdminService } from '../../../../services/barstoolService';
import BarstoolBaseEditor from './BarstoolBaseEditor';
import BarstoolTopEditor from './BarstoolTopEditor';
import { StatusPill } from './barstoolAdminUi';
import { INPUT, formatAddOn } from './barstoolAdmin';

const TABS = [
  { key: 'tops', label: 'Barstools', icon: Armchair },
  { key: 'bases', label: 'Bases', icon: Layers },
];

const Spinner = () => (
  <div className="flex justify-center py-12">
    <div className="h-8 w-8 animate-spin rounded-full border-4 border-dark-600 border-t-primary-500" />
  </div>
);

const ImageTile = ({ url, className = 'h-16 w-16' }) =>
  url ? (
    <ResponsiveImage src={resolveImageUrl(url)} alt="" sizes="64px" fullResolution={false} loading="lazy" className={`${className} shrink-0 rounded-lg border border-dark-600 bg-white object-contain p-1`} />
  ) : (
    <div className={`${className} shrink-0 rounded-lg border border-dashed border-dark-600 bg-dark-700`} />
  );

const baseOption = (base) => ({
  value: String(base.id),
  label: base.is_active ? base.name : `${base.name} (hidden)`,
});

const statusLabel = (row) => {
  if (row.enabled === false) return 'Off for this product';
  if (!row.product?.is_active) return 'Product inactive';
  return 'No active base';
};

/** Turn "Change the base" on for a product outside the base-customizer categories */
const ProductPickerModal = ({ isOpen, onClose, onPick, listedIds }) => {
  const [search, setSearch] = useState('');
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!isOpen) return undefined;
    let cancelled = false;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const page = await apiClient.get('/api/v1/admin/products', {
          params: { page_size: 40, search: search.trim() || undefined, sort_by: 'name' },
        });
        if (!cancelled) setResults(page?.items || []);
      } catch {
        if (!cancelled) setResults([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isOpen, search]);

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Add one product" size="md">
      <div className="space-y-3">
        <p className="text-sm text-dark-200">
          For a product outside your barstool categories. Products in those categories are already listed.
        </p>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-dark-400" />
          <input autoFocus value={search} onChange={(e) => setSearch(e.target.value)} className={`${INPUT} pl-9`} placeholder="Model number or name…" />
        </div>
        <ul className="max-h-[50vh] min-h-[8rem] space-y-1 overflow-y-auto">
          {loading && results.length === 0 && <li><Spinner /></li>}
          {!loading && results.length === 0 && <li className="p-4 text-center text-sm text-dark-300">No products found.</li>}
          {results.map((p) => {
            const listed = listedIds.has(p.id);
            return (
              <li key={p.id}>
                <button
                  type="button"
                  disabled={listed}
                  onClick={() => onPick(p)}
                  className="flex w-full items-center gap-3 rounded-lg p-2 text-left hover:bg-dark-500/40 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <ImageTile url={p.primary_image_url || p.thumbnail} className="h-12 w-12" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-dark-50">{p.name}</span>
                    <span className="text-xs text-dark-300">
                      {p.model_number}{p.category?.name ? ` · ${p.category.name}` : ''}{p.is_active ? '' : ' · inactive'}
                    </span>
                  </span>
                  {listed && <span className="text-xs text-dark-300">Already listed</span>}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </Modal>
  );
};

/**
 * Barstools: the products that can change their base, and the shared bases.
 * Products come from categories with "Change the base" on (set in
 * Categories); per-product settings narrow the bases, add cutouts, or turn
 * one product on or off.
 */
const BarstoolManagement = () => {
  const toast = useToast();
  const [tab, setTab] = useUrlState('tab', 'tops');
  const [productId, setProductId] = useUrlState('product', null);
  const [baseId, setBaseId] = useUrlState('base', null);
  const [rows, setRows] = useState([]);
  const [publicEnabled, setPublicEnabled] = useState(true);
  const [enabledCategories, setEnabledCategories] = useState([]);
  const [bases, setBases] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [editing, setEditing] = useState(null);

  const load = useCallback(async () => {
    try {
      const [productList, baseList] = await Promise.all([
        barstoolAdminService.listProducts(),
        barstoolAdminService.listBases(),
      ]);
      setRows(productList?.items || []);
      setPublicEnabled(productList?.public_enabled !== false);
      setEnabledCategories(productList?.enabled_categories || []);
      setBases(baseList || []);
    } catch (err) {
      toast.error(apiErrorText(err, 'Failed to load barstools'));
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  // A product opened from the product editor may not be listed yet, so load it directly
  useEffect(() => {
    if (!productId) {
      setEditing(null);
      return undefined;
    }
    let cancelled = false;
    barstoolAdminService.getProduct(productId)
      .then((row) => { if (!cancelled) setEditing(row); })
      .catch(() => {
        if (cancelled) return;
        toast.error('Product not found');
        setProductId(null);
      });
    return () => { cancelled = true; };
  }, [productId, toast, setProductId]);

  const baseById = useMemo(() => new Map(bases.map((b) => [b.id, b])), [bases]);
  const listedIds = useMemo(() => new Set(rows.map((r) => r.product_id)), [rows]);
  const activeBaseCount = bases.filter((b) => b.is_active).length;
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) => `${r.product?.name} ${r.product?.model_number}`.toLowerCase().includes(q));
  }, [rows, search]);
  const productSelection = useBulkSelection(filtered, (row) => row.product_id);
  const baseSelection = useBulkSelection(bases);
  useExclusiveSelections(productSelection, baseSelection);
  const shownProductIds = useMemo(() => filtered.map((row) => row.product_id), [filtered]);

  const productActions = useMemo(() => {
    const options = bases.map(baseOption);
    const activeOptions = bases.filter((base) => base.is_active).map(baseOption);
    return [
      {
        label: 'Button',
        options: [
          { value: 'follow', label: 'Follow categories' },
          { value: 'on', label: 'On' },
          { value: 'off', label: 'Off' },
        ],
        run: (ids, value) => barstoolAdminService.batchProducts({ product_ids: ids, button: value }),
      },
      {
        label: 'Remove bases',
        multiple: true,
        options,
        run: (ids, values) => barstoolAdminService.batchProducts({
          product_ids: ids,
          remove_base_ids: values.map(Number),
        }),
      },
      {
        label: 'Add bases',
        multiple: true,
        options: activeOptions,
        run: (ids, values) => barstoolAdminService.batchProducts({
          product_ids: ids,
          add_base_ids: values.map(Number),
        }),
      },
      {
        label: 'Every active base',
        confirm: true,
        run: (ids) => barstoolAdminService.batchProducts({ product_ids: ids, bases: 'all' }),
      },
      {
        label: 'Default base',
        options: [{ value: 'none', label: 'First offered base' }, ...activeOptions],
        run: (ids, value) => barstoolAdminService.batchProducts({
          product_ids: ids,
          ...(value === 'none' ? { clear_default: true } : { default_base_id: Number(value) }),
        }),
      },
    ];
  }, [bases]);
  const baseActions = useMemo(() => [
    { label: 'Show on site', run: (ids) => barstoolAdminService.batchBases({ base_ids: ids, is_active: true }) },
    { label: 'Hide', tone: 'danger', run: (ids) => barstoolAdminService.batchBases({ base_ids: ids, is_active: false }) },
    {
      label: 'Delete',
      tone: 'danger',
      confirm: true,
      run: (ids) => barstoolAdminService.batchBases({ base_ids: ids, delete: true }),
    },
  ], []);

  const editingBase = baseId === 'new' ? 'new' : baseId ? bases.find((b) => String(b.id) === baseId) : null;

  useEffect(() => {
    if (!loading && baseId && !editingBase) {
      toast.error('Base not found');
      setBaseId(null);
    }
  }, [loading, baseId, editingBase, toast, setBaseId]);

  const handlePick = async (product) => {
    try {
      await barstoolAdminService.saveProduct(product.id, { enabled: true });
      setPickerOpen(false);
      toast.success(`${product.name} now offers “Change the base”`);
      await load();
      setProductId(String(product.id), { push: true });
    } catch (err) {
      toast.error(apiErrorText(err, 'Failed to add product'));
    }
  };

  if (productId) {
    if (!editing || loading) return <Spinner />;
    return (
      <BarstoolTopEditor
        key={editing.product_id}
        row={editing}
        bases={bases}
        publicEnabled={publicEnabled}
        onBack={() => setProductId(null)}
        onSave={() => {
          toast.success('Barstool saved');
          setProductId(null);
          load();
        }}
      />
    );
  }

  if (editingBase) {
    return (
      <BarstoolBaseEditor
        key={baseId}
        base={editingBase === 'new' ? null : editingBase}
        tops={rows}
        onBack={() => setBaseId(null)}
        onSave={() => {
          toast.success(editingBase === 'new' ? 'Base added' : 'Base saved');
          setBaseId(null);
          load();
        }}
      />
    );
  }

  const handleDeleteBase = async (base) => {
    if (!confirm(`Delete the base "${base.name}"? Existing quotes keep its name.`)) return;
    try {
      await barstoolAdminService.deleteBase(base.id);
      toast.success('Base deleted');
      load();
    } catch (err) {
      toast.error(apiErrorText(err, 'Failed to delete base'));
    }
  };

  return (
    <AdminPage>
      <AdminPageHeader
        eyebrow="Products"
        title="Barstools"
        description="Barstool products whose base customers can change, and the shared bases they pick from."
        actions={
          tab === 'tops' ? (
            <Button variant="outline" onClick={() => setPickerOpen(true)}>
              <Plus className="mr-2 h-4 w-4" /> Add one product
            </Button>
          ) : (
            <Button onClick={() => setBaseId('new', { push: true })} className="bg-primary-600 hover:bg-primary-500">
              <Plus className="mr-2 h-4 w-4" /> Add Base
            </Button>
          )
        }
      />

      <div className="flex items-start gap-3 rounded-xl border border-dark-700 bg-dark-800 p-4 text-sm">
        <FolderTree className="mt-0.5 h-5 w-5 shrink-0 text-primary-400" />
        <div className="space-y-1">
          {enabledCategories.length ? (
            <p className="text-dark-100">
              “Change the base” is on for: <span className="font-medium text-dark-50">{enabledCategories.join(', ')}</span>.
              Every product in them is listed here.
            </p>
          ) : (
            <p className="text-dark-100">No category has “Change the base” turned on yet.</p>
          )}
          <p className="text-dark-300">
            Turn it on or off per category or subcategory in{' '}
            <Link to="/admin/categories" className="text-primary-400 hover:text-primary-300">Categories</Link>
            {' '}(Barstool base customizer). Tick several to change them together, or open one to set its images and cutout.
          </p>
        </div>
      </div>

      {!publicEnabled && (
        <div className="flex items-start gap-3 rounded-xl border border-amber-700/50 bg-amber-900/20 p-4 text-sm text-amber-100">
          <EyeOff className="mt-0.5 h-5 w-5 shrink-0" />
          <p>
            Customers can’t see “Change the base” yet. The buttons, the customize page, and base choices on quotes stay hidden while the barstools are being finished. This screen still works.
          </p>
        </div>
      )}

      <div className="inline-flex items-center gap-1 rounded-lg border border-white/[0.07] bg-dark-950/60 p-1" role="tablist">
        {TABS.map(({ key, label, icon }) => {
          const Icon = icon;
          return (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              onClick={() => setTab(key)}
              className={`flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-sm font-medium transition-colors ${
                tab === key ? 'bg-white/[0.08] text-dark-50 shadow-sm' : 'text-dark-200 hover:bg-white/[0.04] hover:text-dark-50'
              }`}
            >
              <Icon className={`h-4 w-4 ${tab === key ? 'text-primary-500' : ''}`} />
              {label}
              <span className={`ml-0.5 rounded px-1.5 py-0.5 text-xs tabular-nums ${tab === key ? 'bg-primary-500/15 text-primary-300' : 'bg-white/[0.05] text-dark-200'}`}>
                {key === 'tops' ? rows.length : bases.length}
              </span>
            </button>
          );
        })}
      </div>

      {loading ? (
        <Spinner />
      ) : tab === 'tops' ? (
        rows.length === 0 ? (
          <Card className="bg-dark-800 border-dark-700">
            <div className="py-10 text-center">
              <Armchair className="mx-auto mb-4 h-14 w-14 text-dark-600" />
              <h3 className="mb-2 text-lg font-semibold text-dark-200">No barstools yet</h3>
              <p className="mx-auto mb-6 max-w-md text-dark-300">
                Edit your barstool category in Categories and set “Barstool base customizer” to On. Its products show up here.
              </p>
              <Link to="/admin/categories" className="inline-flex rounded-lg bg-primary-600 px-4 py-2 text-sm font-medium text-white hover:bg-primary-500">
                Go to Categories
              </Link>
            </div>
          </Card>
        ) : (
          <div className="space-y-3">
            {activeBaseCount === 0 && (
              <p className="rounded-lg border border-amber-700/50 bg-amber-900/20 p-3 text-sm text-amber-200">
                No active bases yet, so no barstool shows “Change the base”. Add bases on the Bases tab.
              </p>
            )}
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative min-w-[16rem] flex-1 max-w-sm">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-dark-400" />
                <input value={search} onChange={(e) => setSearch(e.target.value)} className={`${INPUT} pl-9`} placeholder="Filter by name or model…" />
              </div>
              <label className="flex items-center gap-2 text-sm text-dark-200">
                <SelectAllCheckbox selection={productSelection} label="Select all shown barstools" />
                Select shown
              </label>
            </div>
            <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {filtered.map((row) => {
                const defaultBase = baseById.get(row.default_base_id);
                const selected = productSelection.isSelected(row.product_id);
                return (
                  <li key={row.product_id} className="relative">
                    <div className="absolute left-3 top-3 z-10">
                      <RowCheckbox
                        selection={productSelection}
                        id={row.product_id}
                        orderedIds={shownProductIds}
                        label={`Select ${row.product?.name || 'barstool'}`}
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => setProductId(String(row.product_id), { push: true })}
                      className={`flex h-full w-full items-center gap-4 rounded-xl border bg-dark-800 p-3 pl-10 text-left transition-colors hover:border-dark-500 ${
                        selected ? 'border-primary-500' : 'border-dark-700'
                      }`}
                    >
                      <ImageTile url={row.cutout_url || row.photo_url || row.product?.primary_image_url || row.product?.thumbnail} className="h-20 w-20" />
                      <span className="min-w-0 flex-1 space-y-1">
                        <span className="block truncate font-semibold text-dark-50">{row.product?.name}</span>
                        <span className="block text-xs text-dark-300">
                          {row.product?.model_number} ·{' '}
                          {row.enabled === true && !row.category_source ? 'added by hand' : row.category_source || 'not in a barstool category'}
                        </span>
                        <span className="block text-xs text-dark-300">
                          {row.base_ids.length ? `${row.base_ids.length} chosen base${row.base_ids.length === 1 ? '' : 's'}` : 'All bases'}
                          {row.cutout_url ? '' : row.photo_url ? ' · no cutout' : ' · no top image yet'}
                        </span>
                        {defaultBase && (
                          <span className="flex items-center gap-1 text-xs text-dark-200">
                            <Star className="h-3 w-3 fill-current text-primary-400" /> {defaultBase.name}
                          </span>
                        )}
                        <StatusPill active={row.is_customizable} activeLabel="Live" inactiveLabel={statusLabel(row)} />
                      </span>
                    </button>
                  </li>
                );
              })}
              {filtered.length === 0 && <li className="p-4 text-sm text-dark-300">No barstools match “{search}”.</li>}
            </ul>
          </div>
        )
      ) : bases.length === 0 ? (
        <Card className="bg-dark-800 border-dark-700">
          <div className="py-10 text-center">
            <Layers className="mx-auto mb-4 h-14 w-14 text-dark-600" />
            <h3 className="mb-2 text-lg font-semibold text-dark-200">No bases yet</h3>
            <p className="mx-auto mb-6 max-w-md text-dark-300">Add each base once with its photo, price add-on, and an optional transparent cutout. Every barstool offers every active base unless you narrow it per product.</p>
            <Button onClick={() => setBaseId('new', { push: true })}>Add Base</Button>
          </div>
        </Card>
      ) : (
        <div className="space-y-3">
        <label className="flex items-center gap-2 text-sm text-dark-200">
          <SelectAllCheckbox selection={baseSelection} label="Select all bases" />
          Select all
        </label>
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {bases.map((base) => (
            <li key={base.id} className={`flex items-center gap-3 rounded-xl border bg-dark-800 p-3 ${baseSelection.isSelected(base.id) ? 'border-primary-500' : 'border-dark-700'}`}>
              <RowCheckbox selection={baseSelection} id={base.id} label={`Select ${base.name}`} />
              <button type="button" onClick={() => setBaseId(String(base.id), { push: true })} className="flex min-w-0 flex-1 items-center gap-4 text-left">
                <ImageTile url={base.cutout_url || base.photo_url} className="h-20 w-20" />
                <span className="min-w-0 flex-1 space-y-1">
                  <span className="block truncate font-semibold text-dark-50">{base.name}</span>
                  <span className="block text-xs text-dark-300">
                    {formatAddOn(base.price_adjustment)}
                    {base.cutout_url ? '' : ' · no cutout'}
                  </span>
                  <StatusPill active={base.is_active} />
                </span>
              </button>
              <button
                type="button"
                onClick={() => handleDeleteBase(base)}
                className="shrink-0 rounded p-2 text-sm text-red-300 hover:bg-red-900/20"
                aria-label={`Delete ${base.name}`}
              >
                Delete
              </button>
            </li>
          ))}
        </ul>
        </div>
      )}

      {tab === 'tops' ? (
        <BulkActionBar selection={productSelection} resource="barstools" actions={productActions} onDone={load} noun="barstool" />
      ) : (
        <BulkActionBar selection={baseSelection} resource="barstools" actions={baseActions} onDone={load} noun="base" />
      )}

      <ProductPickerModal
        isOpen={pickerOpen}
        onClose={() => setPickerOpen(false)}
        onPick={handlePick}
        listedIds={listedIds}
      />
    </AdminPage>
  );
};

export default BarstoolManagement;
