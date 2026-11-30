import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertTriangle, ChevronDown, ChevronRight, Download, Edit, FileSpreadsheet,
  FileText, Loader2, Search, X,
} from 'lucide-react';
import Card from '../../ui/Card';
import { FieldError } from '../formFeedback.jsx';
import { apiErrorText, focusFirstInvalid, invalidInputClass } from '../formFeedback';
import Button from '../../ui/Button';
import ResponsiveImage from '../../ui/ResponsiveImage';
import { resolveImageUrl, formatStockStatus } from '../../../utils/apiHelpers';
import { useToast } from '../../../contexts/ToastContext';
import { useAdminRefresh } from '../../../contexts/AdminRefreshContext';
import {
  downloadProductIndex, downloadProductsExcel, getRegister, updateProduct, updateVariation,
} from '../../../services/catalogToolsService';
import apiClient from '../../../config/apiClient';
import { AdminPage, AdminPageHeader } from '../ui/AdminPage';
import useBulkSelection, { useExclusiveSelections } from '../../../hooks/useBulkSelection';
import BulkActionBar from '../bulk/BulkActionBar';
import { SelectAllCheckbox, SelectCell } from '../bulk/SelectCheckbox';
import { openOnRowClick, openRowInNewTab } from '../bulk/rowClick';
import { ACTIVE_ACTIONS, retiredBy } from '../bulk/bulkActions';
import useMaterialLists from '../../../hooks/useMaterialLists';
import { productBulkActions, variationBulkActions } from './productBulkActions';
import { useUrlState } from '../../../hooks/useUrlState';
import useProductTaxonomy, { categoryTreeIds } from '../../../hooks/useProductTaxonomy';
import ProductTaxonomyFilters from './ProductTaxonomyFilters';

const PAGE_SIZE = 100;
const INPUT = 'px-3 py-2 bg-dark-700 border border-dark-600 rounded-lg text-sm text-dark-50 focus:border-primary-500 focus:ring-1 focus:ring-primary-500 outline-none';

const modelLabel = (p) => [p.model_number, p.model_suffix].filter(Boolean).join(' ');
const categoryLabel = (p) => [p.parent_category_name, p.category_name].filter(Boolean).join(' / ');
const errorText = (error, fallback) => apiErrorText(error, fallback);

/** Click-to-edit text cell; commits on Enter / blur, Escape cancels. */
const EditableText = ({ value, onSave, className = '', placeholder = '—' }) => {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value || '');
  const [error, setError] = useState('');
  const inputRef = useRef(null);
  const cancelRef = useRef(false);
  const fieldId = useId();

  const commit = async () => {
    if (cancelRef.current) {
      cancelRef.current = false;
      return;
    }
    const next = draft.trim();
    if (!next || next === (value || '')) {
      setDraft(value || '');
      setError('');
      setEditing(false);
      return;
    }
    const message = await onSave(next);
    if (message) {
      setError(message);
      setEditing(true);
      requestAnimationFrame(() => focusFirstInvalid(inputRef.current?.parentElement));
    } else {
      setError('');
      setEditing(false);
    }
  };

  if (editing) {
    return (
      <>
        <input
          ref={inputRef}
          id={fieldId}
          autoFocus
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${fieldId}-error` : undefined}
          className={`${INPUT} py-1 w-full ${invalidInputClass(!!error)}`}
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            if (error) setError('');
          }}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
            if (e.key === 'Escape') {
              cancelRef.current = true;
              setDraft(value || '');
              setError('');
              setEditing(false);
            }
          }}
        />
        <span className="block whitespace-normal">
          <FieldError id={fieldId} error={error} />
        </span>
      </>
    );
  }
  return (
    <button
      type="button"
      title="Click to edit"
      onClick={() => { cancelRef.current = false; setDraft(value || ''); setError(''); setEditing(true); }}
      className={`text-left hover:bg-dark-700 rounded px-1 -mx-1 ${className}`}
    >
      {value || <span className="text-dark-400">{placeholder}</span>}
    </button>
  );
};

/**
 * Product Register - the master list of every product and variation,
 * active or not, with data-quality flags, quick edits, bulk changes and
 * exports of the whole product base (Excel workbook, product index PDF).
 */
const ProductRegister = () => {
  const toast = useToast();
  const toastError = toast.error; // stable (the toast object itself is not)
  const navigate = useNavigate();
  const { refreshKeys } = useAdminRefresh();

  const [data, setData] = useState({ products: [], families: [], issue_labels: {} });
  const [loading, setLoading] = useState(true);
  const [search, setSearchParam] = useUrlState('q', '');
  const [status, setStatusParam] = useUrlState('status', 'all');
  const [familyFilter, setFamilyParam] = useUrlState('family', '');
  const [categoryFilter, setCategoryParam] = useUrlState('category', '');
  const [subcategoryFilter, setSubcategoryParam] = useUrlState('subcategory', '');
  const [issueFilter, setIssueParam] = useUrlState('issue', '');
  const [pageNum, setPageNum] = useUrlState('page', 1);
  const page = Math.max(0, pageNum - 1);
  // Filter changes go back to the first page (in the handler, not an effect, so a deep-linked page survives load)
  const withPageReset = (setter) => (value) => { setter(value); setPageNum(1); };
  const setSearch = withPageReset(setSearchParam);
  const setStatus = withPageReset(setStatusParam);
  const setTaxonomyFilters = (next) => {
    if ('category' in next) setCategoryParam(next.category);
    if ('subcategory' in next) setSubcategoryParam(next.subcategory);
    if ('family' in next) setFamilyParam(next.family);
    setPageNum(1);
  };
  const setIssueFilter = withPageReset(setIssueParam);
  const [expanded, setExpanded] = useState(() => new Set());
  const taxonomy = useProductTaxonomy();
  const [supplierLinks, setSupplierLinks] = useState([]);
  const [busy, setBusy] = useState(null);
  const [includeInactive, setIncludeInactive] = useState(true);

  const load = useCallback(async () => {
    try {
      setData(await getRegister());
    } catch (error) {
      toastError(errorText(error, 'Failed to load the product register'));
    } finally {
      setLoading(false);
    }
  }, [toastError]);

  useEffect(() => { load(); }, [load, refreshKeys.register]);
  useEffect(() => {
    apiClient
      .get('/api/v1/admin/material-sources')
      .then((r) => setSupplierLinks((r || []).filter((s) => s.is_active)))
      .catch(() => {});
  }, []);

  // Category matches the product's primary or extra listings, nested categories included
  const categoryIds = useMemo(
    () => (Number(categoryFilter) ? categoryTreeIds(taxonomy.categories, Number(categoryFilter)) : null),
    [categoryFilter, taxonomy.categories]
  );

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    const listed = (ids, filter) => (filter === 'none' ? !ids.length : ids.includes(Number(filter)));
    return data.products.filter((p) => {
      if (status === 'active' && !p.is_active) return false;
      if (status === 'inactive' && p.is_active) return false;
      if (familyFilter && !listed(p.family_ids || [], familyFilter)) return false;
      if (categoryIds && !(p.category_ids || []).some((id) => categoryIds.has(id))) return false;
      if (subcategoryFilter && !listed(p.subcategory_ids || [], subcategoryFilter)) return false;
      if (issueFilter === 'any' ? !p.issues.length : issueFilter && !p.issues.includes(issueFilter)) return false;
      if (!term) return true;
      return (
        modelLabel(p).toLowerCase().includes(term)
        || p.name.toLowerCase().includes(term)
        || (p.family_name || '').toLowerCase().includes(term)
        || p.variations.some((v) => (v.sku || '').toLowerCase().includes(term) || (v.name || '').toLowerCase().includes(term))
      );
    });
  }, [data.products, search, status, familyFilter, categoryIds, subcategoryFilter, issueFilter]);

  const stats = useMemo(() => ({
    products: data.products.length,
    active: data.products.filter((p) => p.is_active).length,
    variations: data.products.reduce((n, p) => n + p.variations.length, 0),
    flagged: data.products.filter((p) => p.issues.length).length,
  }), [data.products]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const visible = filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  const patchLocalProduct = (id, changes) =>
    setData((prev) => ({ ...prev, products: prev.products.map((p) => (p.id === id ? { ...p, ...changes } : p)) }));

  const patchLocalVariation = (productId, variationId, changes) =>
    setData((prev) => ({
      ...prev,
      products: prev.products.map((p) => (p.id !== productId ? p : {
        ...p,
        variations: p.variations.map((v) => (v.id === variationId ? { ...v, ...changes } : v)),
      })),
    }));

  const saveProduct = async (product, changes) => {
    try {
      await updateProduct(product.id, changes);
      patchLocalProduct(product.id, changes);
      toast.success(`${modelLabel(product)} updated`);
      return '';
    } catch (error) {
      const text = errorText(error, 'Update failed');
      toast.error(text);
      return text;
    }
  };

  const saveVariation = async (product, variation, changes) => {
    try {
      const saved = await updateVariation(variation.id, changes);
      patchLocalVariation(product.id, variation.id, saved);
      return '';
    } catch (error) {
      const text = errorText(error, 'Update failed');
      toast.error(text);
      return text;
    }
  };

  const toggle = (setter, id) => setter((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  // Selection spans every product matching the filters, not just this page
  const selection = useBulkSelection(filtered);
  const filteredVariations = useMemo(() => filtered.flatMap((p) => p.variations), [filtered]);
  const variationSelection = useBulkSelection(filteredVariations);
  useExclusiveSelections(selection, variationSelection);

  const materials = useMaterialLists(selection.count > 0);
  const productActions = useMemo(() => [
    ...productBulkActions({ ...taxonomy, families: data.families, supplierLinks, materials }),
    ...ACTIVE_ACTIONS,
  ], [taxonomy, data.families, supplierLinks, materials]);
  const variationActions = useMemo(() => variationBulkActions({ families: data.families }), [data.families]);

  const runExport = async (kind) => {
    setBusy(kind);
    try {
      if (kind === 'excel') await downloadProductsExcel(includeInactive);
      else await downloadProductIndex(includeInactive);
    } catch (error) {
      toast.error(errorText(error, 'Export failed'));
    } finally {
      setBusy(null);
    }
  };

  if (loading) {
    return (
      <AdminPage>
        <div className="flex items-center justify-center h-64">
          <Loader2 className="w-8 h-8 animate-spin text-primary-500" />
        </div>
      </AdminPage>
    );
  }

  return (
    <AdminPage>
      <AdminPageHeader
        eyebrow="Products"
        title="Product Register"
        description={
          <>
            Every product and variation, live or not: {stats.products} products ({stats.active} active),{' '}
            {stats.variations} variations, {stats.flagged} with missing data.
          </>
        }
        actions={
          <>
            <label className="flex items-center gap-2 text-sm text-dark-200 mr-2">
              <input
                type="checkbox"
                checked={includeInactive}
                onChange={(e) => setIncludeInactive(e.target.checked)}
                className="accent-primary-500"
              />
              Include inactive
            </label>
            <Button size="sm" variant="outline" onClick={() => runExport('excel')} disabled={!!busy}>
              {busy === 'excel' ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <FileSpreadsheet className="w-4 h-4 mr-2" />}
              Excel
            </Button>
            <Button size="sm" variant="outline" onClick={() => runExport('index')} disabled={!!busy}>
              {busy === 'index' ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <FileText className="w-4 h-4 mr-2" />}
              Product Index PDF
            </Button>
          </>
        }
      />

      <Card className="bg-dark-800 border-dark-700">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
          <div className="relative lg:col-span-2">
            <Search className="w-4 h-4 text-dark-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              className={`${INPUT} w-full pl-9`}
              placeholder="Search model, name, SKU, family…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <select className={INPUT} value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
            <option value="all">All statuses</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </select>
          <ProductTaxonomyFilters
            taxonomy={taxonomy}
            families={data.families}
            category={categoryFilter}
            subcategory={subcategoryFilter}
            family={familyFilter}
            onChange={setTaxonomyFilters}
            selectClassName={INPUT}
          />
        </div>
        <div className="flex flex-wrap gap-2 mt-3">
          {[['', 'All'], ['any', 'Any missing data'], ...Object.entries(data.issue_labels)].map(([key, label]) => (
            <button
              key={key || 'all'}
              type="button"
              onClick={() => setIssueFilter(key)}
              className={`px-3 py-1 rounded-full text-xs border transition-colors ${
                issueFilter === key
                  ? 'bg-primary-500 text-dark-900 border-primary-500'
                  : 'border-dark-600 text-dark-200 hover:border-primary-500'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </Card>

      <Card className="bg-dark-800 border-dark-700 p-0 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-dark-900/60 text-dark-300 text-xs uppercase tracking-wide">
              <tr>
                <th className="p-3 w-10">
                  <SelectAllCheckbox selection={selection} label="Select all matching products" />
                </th>
                <th className="p-3 w-14" />
                <th className="p-3 text-left">Model</th>
                <th className="p-3 text-left">Name</th>
                <th className="p-3 text-left hidden md:table-cell">Family</th>
                <th className="p-3 text-left hidden lg:table-cell">Category</th>
                <th className="p-3 text-left">Variations</th>
                <th className="p-3 text-left">Status</th>
                <th className="p-3 text-left hidden md:table-cell">Missing</th>
                <th className="p-3 w-10" />
              </tr>
            </thead>
            <tbody className="divide-y divide-dark-700">
              {visible.map((p) => {
                const open = expanded.has(p.id);
                const href = `/admin/catalog?edit=${p.id}`;
                return (
                  <Fragment key={p.id}>
                    <tr
                      className={`cursor-pointer hover:bg-dark-700/40 ${selection.isSelected(p.id) ? 'bg-primary-500/5' : ''}`}
                      onClick={openOnRowClick(() => navigate(href), href)}
                      onAuxClick={openRowInNewTab(href)}
                    >
                      <SelectCell
                        selection={selection}
                        id={p.id}
                        orderedIds={visible.map((row) => row.id)}
                        label={`Select ${modelLabel(p)}`}
                        className="p-3"
                      />
                      <td className="p-2">
                        <Link to={href} tabIndex={-1} className="block w-10">
                        {p.default_image ? (
                          <ResponsiveImage
                            sizes="40px"
                            fullResolution={false}
                            src={resolveImageUrl(p.default_image)}
                            alt=""
                            className="w-10 h-10 object-contain rounded bg-dark-700"
                          />
                        ) : (
                          <div className="w-10 h-10 rounded bg-dark-700" />
                        )}
                        </Link>
                      </td>
                      <td className="p-3 font-mono text-dark-50 whitespace-nowrap">
                        <EditableText value={p.model_number} onSave={(v) => saveProduct(p, { model_number: v })} />
                        {p.model_suffix && <span className="ml-1 text-dark-300">{p.model_suffix}</span>}
                      </td>
                      <td className="p-3 text-dark-100 min-w-[12rem]">
                        <EditableText value={p.name} onSave={(v) => saveProduct(p, { name: v })} />
                      </td>
                      <td className="p-3 text-dark-200 hidden md:table-cell">{p.family_name || <span className="text-dark-500">—</span>}</td>
                      <td className="p-3 text-dark-300 hidden lg:table-cell">{categoryLabel(p) || '—'}</td>
                      <td className="p-3">
                        <button
                          type="button"
                          onClick={() => toggle(setExpanded, p.id)}
                          disabled={!p.variations.length}
                          className="inline-flex items-center gap-1 text-dark-200 hover:text-primary-400 disabled:text-dark-500"
                        >
                          {p.variations.length ? (open ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />) : null}
                          {p.variations.length}
                        </button>
                      </td>
                      <td className="p-3">
                        <button
                          type="button"
                          title="Click to toggle"
                          onClick={() => saveProduct(p, { is_active: !p.is_active })}
                          className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                            p.is_active ? 'bg-green-500/15 text-green-400' : 'bg-dark-600 text-dark-300'
                          }`}
                        >
                          {p.is_active ? 'Active' : 'Inactive'}
                        </button>
                      </td>
                      <td className="p-3 hidden md:table-cell">
                        <div className="flex flex-wrap gap-1">
                          {p.issues.map((issue) => (
                            <span key={issue} className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-400 text-[11px]">
                              <AlertTriangle className="w-3 h-3" />
                              {data.issue_labels[issue] || issue}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="p-3">
                        <Link
                          to={href}
                          title="Open in product editor"
                          className="text-dark-300 hover:text-primary-400"
                        >
                          <Edit className="w-4 h-4" />
                        </Link>
                      </td>
                    </tr>
                    {open && p.variations.map((v) => {
                      const variationHref = `${href}&etab=variations&variation=${v.id}`;
                      return (
                      <tr
                        key={`v${v.id}`}
                        className={`cursor-pointer text-xs ${variationSelection.isSelected(v.id) ? 'bg-primary-500/10' : 'bg-dark-900/40'}`}
                        onClick={openOnRowClick(() => navigate(variationHref), variationHref)}
                        onAuxClick={openRowInNewTab(variationHref)}
                      >
                        <SelectCell
                          selection={variationSelection}
                          id={v.id}
                          orderedIds={p.variations.map((row) => row.id)}
                          label={`Select variation ${v.sku}`}
                          className="p-2 pl-6"
                        />
                        <td className="p-2">
                          {v.default_image && (
                            <Link to={variationHref} tabIndex={-1} className="block w-8 ml-1">
                              <ResponsiveImage sizes="32px" fullResolution={false} src={resolveImageUrl(v.default_image)} alt="" className="w-8 h-8 object-contain rounded bg-dark-700" />
                            </Link>
                          )}
                        </td>
                        <td className="p-2 font-mono text-dark-100">
                          <EditableText value={v.sku} onSave={(val) => saveVariation(p, v, { sku: val })} />
                        </td>
                        <td className="p-2 text-dark-200" colSpan={3}>
                          <EditableText value={v.name} placeholder="Add a name" onSave={(val) => saveVariation(p, v, { name: val })} />
                          <span className="text-dark-400 ml-2">
                            {[v.finish, v.upholstery, v.color].filter(Boolean).join(' · ')}
                          </span>
                        </td>
                        <td />
                        <td className="p-2">
                          <button
                            type="button"
                            onClick={() => saveVariation(p, v, { is_available: !v.is_available })}
                            className={`px-2 py-0.5 rounded-full font-medium ${
                              v.is_available ? 'bg-green-500/15 text-green-400' : 'bg-dark-600 text-dark-300'
                            }`}
                          >
                            {v.is_available ? 'Available' : 'Unavailable'}
                          </button>
                        </td>
                        <td className="p-2 text-dark-400 hidden md:table-cell">{formatStockStatus(v.stock_status)}</td>
                        <td className="p-2 pl-3">
                          <Link to={variationHref} title="Open variation in product editor" className="text-dark-300 hover:text-primary-400">
                            <Edit className="w-3.5 h-3.5" />
                          </Link>
                        </td>
                      </tr>
                      );
                    })}
                  </Fragment>
                );
              })}
              {!visible.length && (
                <tr>
                  <td colSpan={10} className="p-10 text-center text-dark-400">No products match these filters.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="flex items-center justify-between p-3 border-t border-dark-700 text-sm text-dark-300">
          <span>{filtered.length} products</span>
          <div className="flex items-center gap-2">
            <Button size="xs" variant="ghost" disabled={page === 0} onClick={() => setPageNum(page)}>Previous</Button>
            <span>Page {page + 1} of {pageCount}</span>
            <Button size="xs" variant="ghost" disabled={page >= pageCount - 1} onClick={() => setPageNum(page + 2)}>Next</Button>
          </div>
        </div>
      </Card>
      <p className="text-xs text-dark-400 flex items-center gap-1">
        <Download className="w-3 h-3" /> Exports always cover the whole product base, not just the filtered rows.
      </p>

      <BulkActionBar selection={selection} permanentDelete={{ isRetired: retiredBy(filtered) }} resource="products" noun="product" actions={productActions} onDone={load} />
      <BulkActionBar
        selection={variationSelection} permanentDelete={{ isRetired: retiredBy(filteredVariations, (v) => v.is_available === false), retiredLabel: 'unavailable' }}
        resource="variations"
        noun="variation"
        actions={variationActions}
        onDone={load}
      />
    </AdminPage>
  );
};

export default ProductRegister;
