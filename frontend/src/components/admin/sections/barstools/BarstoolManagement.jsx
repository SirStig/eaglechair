import { useCallback, useEffect, useMemo, useState } from 'react';
import { Armchair, Layers, Plus, Search, Star } from 'lucide-react';
import Card from '../../../ui/Card';
import Button from '../../../ui/Button';
import Modal from '../../../ui/Modal';
import apiClient from '../../../../config/apiClient';
import { AdminPage, AdminPageHeader } from '../../ui/AdminPage';
import { useToast } from '../../../../contexts/ToastContext';
import { useUrlState } from '../../../../hooks/useUrlState';
import { apiErrorText } from '../../formFeedback';
import { resolveImageUrl } from '../../../../utils/apiHelpers';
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
    <img src={resolveImageUrl(url)} alt="" loading="lazy" className={`${className} shrink-0 rounded-lg border border-dark-600 bg-white object-contain p-1`} />
  ) : (
    <div className={`${className} shrink-0 rounded-lg border border-dashed border-dark-600 bg-dark-700`} />
  );

/**
 * Pick an existing product to make customizable. "Barstool categories only"
 * is a shortcut; any product can be attached.
 */
const ProductPickerModal = ({ isOpen, onClose, onPick, excludeIds }) => {
  const [search, setSearch] = useState('');
  const [barstoolOnly, setBarstoolOnly] = useState(true);
  const [barstoolCategoryIds, setBarstoolCategoryIds] = useState(null);
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!isOpen || barstoolCategoryIds) return;
    apiClient.get('/api/v1/admin/categories')
      .then((cats) => setBarstoolCategoryIds(
        (Array.isArray(cats) ? cats : [])
          .flatMap((c) => [c, ...(c.subcategories || []).filter((child) => child.type === 'category')])
          .filter((c) => c.spec_profile === 'barstool')
          .map((c) => c.id)
      ))
      .catch(() => setBarstoolCategoryIds([]));
  }, [isOpen, barstoolCategoryIds]);

  useEffect(() => {
    if (!isOpen || (barstoolOnly && !barstoolCategoryIds)) return undefined;
    let cancelled = false;
    const timer = setTimeout(async () => {
      setLoading(true);
      const params = { page_size: 40, search: search.trim() || undefined, sort_by: 'name' };
      const categoryIds = barstoolOnly && barstoolCategoryIds.length ? barstoolCategoryIds : [undefined];
      try {
        const pages = await Promise.all(
          categoryIds.map((category_id) => apiClient.get('/api/v1/admin/products', { params: { ...params, category_id } }))
        );
        const seen = new Set();
        const items = pages.flatMap((p) => p?.items || []).filter((p) => !seen.has(p.id) && seen.add(p.id));
        if (!cancelled) setResults(items);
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
  }, [isOpen, search, barstoolOnly, barstoolCategoryIds]);

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Add a barstool" size="md">
      <div className="space-y-3">
        <p className="text-sm text-dark-200">Pick the product whose base customers can change. The product stays as it is.</p>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-dark-400" />
          <input autoFocus value={search} onChange={(e) => setSearch(e.target.value)} className={`${INPUT} pl-9`} placeholder="Model number or name…" />
        </div>
        <label className="flex cursor-pointer items-center gap-2 text-sm text-dark-200">
          <input type="checkbox" checked={barstoolOnly} onChange={(e) => setBarstoolOnly(e.target.checked)} className="rounded border-dark-500" />
          Barstool categories only
          {barstoolOnly && barstoolCategoryIds?.length === 0 && (
            <span className="text-xs text-dark-400">(no category uses the barstool spec profile, showing all)</span>
          )}
        </label>
        <ul className="max-h-[50vh] min-h-[8rem] space-y-1 overflow-y-auto">
          {loading && results.length === 0 && <li><Spinner /></li>}
          {!loading && results.length === 0 && <li className="p-4 text-center text-sm text-dark-300">No products found.</li>}
          {results.map((p) => {
            const attached = excludeIds.has(p.id);
            return (
              <li key={p.id}>
                <button
                  type="button"
                  disabled={attached}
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
                  {attached && <span className="text-xs text-dark-300">Already added</span>}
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
 * Barstools: shared bases, which products are customizable tops, and which
 * bases fit each top. A product only gets "Change the base" once it is
 * added here with at least one active base.
 */
const BarstoolManagement = () => {
  const toast = useToast();
  const [tab, setTab] = useUrlState('tab', 'tops');
  const [topId, setTopId] = useUrlState('top', null);
  const [baseId, setBaseId] = useUrlState('base', null);
  const [tops, setTops] = useState([]);
  const [bases, setBases] = useState([]);
  const [loading, setLoading] = useState(true);
  const [pickerOpen, setPickerOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const [topList, baseList] = await Promise.all([
        barstoolAdminService.listTops(),
        barstoolAdminService.listBases(),
      ]);
      setTops(topList || []);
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

  const baseById = useMemo(() => new Map(bases.map((b) => [b.id, b])), [bases]);
  const attachedProductIds = useMemo(() => new Set(tops.map((t) => t.product_id)), [tops]);

  const editingTop = topId ? tops.find((t) => String(t.id) === topId) : null;
  const editingBase = baseId === 'new' ? 'new' : baseId ? bases.find((b) => String(b.id) === baseId) : null;

  useEffect(() => {
    if (loading) return;
    if (topId && !editingTop) {
      toast.error('Barstool not found');
      setTopId(null);
    }
    if (baseId && !editingBase) {
      toast.error('Base not found');
      setBaseId(null);
    }
  }, [loading, topId, baseId, editingTop, editingBase, toast, setTopId, setBaseId]);

  const handlePick = async (product) => {
    try {
      const top = await barstoolAdminService.createTop({ product_id: product.id });
      setPickerOpen(false);
      toast.success(`${product.name} added. Now choose its bases.`);
      await load();
      setTopId(String(top.id), { push: true });
    } catch (err) {
      toast.error(apiErrorText(err, 'Failed to add barstool'));
    }
  };

  if (loading && (topId || baseId)) return <Spinner />;

  if (editingTop) {
    return (
      <BarstoolTopEditor
        key={editingTop.id}
        top={editingTop}
        bases={bases}
        onBack={() => setTopId(null)}
        onSave={() => {
          toast.success('Barstool saved');
          setTopId(null);
          load();
        }}
        onRemoved={() => {
          toast.success('Base customization removed');
          setTopId(null);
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
        tops={tops}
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
    const usage = base.top_count ? ` It is attached to ${base.top_count} barstool${base.top_count === 1 ? '' : 's'}.` : '';
    if (!confirm(`Delete the base "${base.name}"?${usage} Existing quotes keep its name.`)) return;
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
        description="Barstools whose base customers can change, and the shared bases they can pick from. Fixed barstools need nothing here."
        actions={
          tab === 'tops' ? (
            <Button onClick={() => setPickerOpen(true)} className="bg-primary-600 hover:bg-primary-500">
              <Plus className="mr-2 h-4 w-4" /> Add Barstool
            </Button>
          ) : (
            <Button onClick={() => setBaseId('new', { push: true })} className="bg-primary-600 hover:bg-primary-500">
              <Plus className="mr-2 h-4 w-4" /> Add Base
            </Button>
          )
        }
      />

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
              {key === 'tops' ? tops.length : bases.length}
            </span>
          </button>
          );
        })}
      </div>

      {loading ? (
        <Spinner />
      ) : tab === 'tops' ? (
        tops.length === 0 ? (
          <Card className="bg-dark-800 border-dark-700">
            <div className="py-10 text-center">
              <Armchair className="mx-auto mb-4 h-14 w-14 text-dark-600" />
              <h3 className="mb-2 text-lg font-semibold text-dark-200">No customizable barstools yet</h3>
              <p className="mx-auto mb-6 max-w-md text-dark-300">
                {bases.length === 0
                  ? 'Start by adding the bases on the Bases tab, then add the barstools they fit.'
                  : 'Add a barstool product and choose which bases it accepts.'}
              </p>
              <Button onClick={() => (bases.length === 0 ? setTab('bases') : setPickerOpen(true))}>
                {bases.length === 0 ? 'Go to Bases' : 'Add Barstool'}
              </Button>
            </div>
          </Card>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {tops.map((top) => {
              const defaultBase = baseById.get(top.default_base_id);
              const activeCount = top.base_ids.filter((id) => baseById.get(id)?.is_active).length;
              const live = top.is_active && top.product_is_active && activeCount > 0;
              return (
                <li key={top.id}>
                  <button
                    type="button"
                    onClick={() => setTopId(String(top.id), { push: true })}
                    className="flex h-full w-full items-center gap-4 rounded-xl border border-dark-700 bg-dark-800 p-3 text-left transition-colors hover:border-dark-500"
                  >
                    <ImageTile url={top.cutout_url || top.product?.primary_image_url || top.product?.thumbnail} className="h-20 w-20" />
                    <span className="min-w-0 flex-1 space-y-1">
                      <span className="block truncate font-semibold text-dark-50">{top.product?.name}</span>
                      <span className="block text-xs text-dark-300">
                        {top.product?.model_number} · {top.base_ids.length} base{top.base_ids.length === 1 ? '' : 's'}
                        {top.cutout_url ? '' : ' · no cutout'}
                      </span>
                      {defaultBase && (
                        <span className="flex items-center gap-1 text-xs text-dark-200">
                          <Star className="h-3 w-3 fill-current text-primary-400" /> {defaultBase.name}
                        </span>
                      )}
                      <StatusPill
                        active={live}
                        activeLabel="Live"
                        inactiveLabel={!top.is_active ? 'Off' : !top.product_is_active ? 'Product inactive' : 'Needs a base'}
                      />
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )
      ) : bases.length === 0 ? (
        <Card className="bg-dark-800 border-dark-700">
          <div className="py-10 text-center">
            <Layers className="mx-auto mb-4 h-14 w-14 text-dark-600" />
            <h3 className="mb-2 text-lg font-semibold text-dark-200">No bases yet</h3>
            <p className="mx-auto mb-6 max-w-md text-dark-300">Add each base once with its photo, price add-on, and an optional transparent cutout.</p>
            <Button onClick={() => setBaseId('new', { push: true })}>Add Base</Button>
          </div>
        </Card>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {bases.map((base) => (
            <li key={base.id} className="flex items-center gap-4 rounded-xl border border-dark-700 bg-dark-800 p-3">
              <button type="button" onClick={() => setBaseId(String(base.id), { push: true })} className="flex min-w-0 flex-1 items-center gap-4 text-left">
                <ImageTile url={base.cutout_url || base.photo_url} className="h-20 w-20" />
                <span className="min-w-0 flex-1 space-y-1">
                  <span className="block truncate font-semibold text-dark-50">{base.name}</span>
                  <span className="block text-xs text-dark-300">
                    {formatAddOn(base.price_adjustment)} · fits {base.top_count} barstool{base.top_count === 1 ? '' : 's'}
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
      )}

      <ProductPickerModal
        isOpen={pickerOpen}
        onClose={() => setPickerOpen(false)}
        onPick={handlePick}
        excludeIds={attachedProductIds}
      />
    </AdminPage>
  );
};

export default BarstoolManagement;
