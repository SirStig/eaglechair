import { useMemo, useState } from 'react';
import { FileSpreadsheet, FileText, Loader2, Search, X } from 'lucide-react';
import Modal from '../../ui/Modal';
import Button from '../../ui/Button';
import { useToast } from '../../../contexts/ToastContext';
import { apiErrorText } from '../formFeedback';
import { downloadRegisterExport } from '../../../services/catalogToolsService';
import ProductTaxonomyFilters from './ProductTaxonomyFilters';
import { filterRegisterProducts, modelLabel } from './registerFilters';

const INPUT = 'px-3 py-2 bg-dark-700 border border-dark-600 rounded-lg text-sm text-dark-50 focus:border-primary-500 focus:ring-1 focus:ring-primary-500 outline-none';
const LIST_CAP = 150;

/**
 * Chooser for a filtered register download. Starts from the register's
 * current filters so the file matches the rows on screen, then narrows.
 */
export default function RegisterExportDialog({
  products,
  taxonomy,
  families,
  issueLabels,
  initialFilters,
  onClose,
}) {
  const toast = useToast();
  const [format, setFormat] = useState('xlsx');
  const [filters, setFilters] = useState(initialFilters);
  const [excluded, setExcluded] = useState([]);
  const [finder, setFinder] = useState('');
  const [busy, setBusy] = useState(false);

  const included = useMemo(() => filterRegisterProducts(products, {
    ...filters,
    categories: taxonomy.categories,
    excludeIds: excluded,
  }), [products, filters, taxonomy.categories, excluded]);

  const finderTerm = finder.trim().toLowerCase();
  const matches = finderTerm
    ? included.filter((p) => modelLabel(p).toLowerCase().includes(finderTerm) || (p.name || '').toLowerCase().includes(finderTerm))
    : included;
  const shown = matches.slice(0, LIST_CAP);
  const removed = excluded
    .map((id) => products.find((p) => p.id === id))
    .filter(Boolean);

  const setFilter = (patch) => setFilters((prev) => ({ ...prev, ...patch }));

  const download = async () => {
    setBusy(true);
    try {
      await downloadRegisterExport(format, included.map((p) => p.id));
      onClose();
    } catch (error) {
      toast.error(apiErrorText(error, 'Export failed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal isOpen onClose={busy ? () => {} : onClose} title="Export product register" size="lg" closeOnOverlayClick={!busy}>
      <div className="space-y-4">
        <div role="radiogroup" aria-label="Format" className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant={format === 'xlsx' ? 'primary' : 'outline'}
            role="radio"
            aria-checked={format === 'xlsx'}
            onClick={() => setFormat('xlsx')}
            disabled={busy}
          >
            <FileSpreadsheet className="w-4 h-4 mr-2" />
            Excel
          </Button>
          <Button
            type="button"
            size="sm"
            variant={format === 'pdf' ? 'primary' : 'outline'}
            role="radio"
            aria-checked={format === 'pdf'}
            onClick={() => setFormat('pdf')}
            disabled={busy}
          >
            <FileText className="w-4 h-4 mr-2" />
            PDF
          </Button>
        </div>
        <p className="text-xs text-dark-400">
          Both files use the register columns: model, name, family, category, variations, status, and missing data.
        </p>

        <div className="relative">
          <Search className="w-4 h-4 text-dark-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            className={`${INPUT} w-full pl-9`}
            placeholder="Search model, name, SKU, family…"
            value={filters.search}
            onChange={(e) => setFilter({ search: e.target.value })}
            aria-label="Search"
            disabled={busy}
          />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <select
            className={INPUT}
            value={filters.status}
            onChange={(e) => setFilter({ status: e.target.value })}
            aria-label="Status"
            disabled={busy}
          >
            <option value="all">All statuses</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </select>
          <ProductTaxonomyFilters
            taxonomy={taxonomy}
            families={families}
            category={filters.category}
            subcategory={filters.subcategory}
            family={filters.family}
            onChange={setFilter}
            selectClassName={INPUT}
          />
        </div>
        <label className="flex items-center gap-2 text-sm text-dark-200">
          <input
            type="checkbox"
            checked={filters.includeInactive}
            onChange={(e) => setFilter({ includeInactive: e.target.checked })}
            className="accent-primary-500"
            disabled={busy}
          />
          Include inactive products
        </label>
        <div className="flex flex-wrap gap-2">
          {[['', 'All'], ['any', 'Any missing data'], ...Object.entries(issueLabels)].map(([key, label]) => (
            <button
              key={key || 'all'}
              type="button"
              disabled={busy}
              onClick={() => setFilter({ issue: key })}
              className={`px-3 py-1 rounded-full text-xs border transition-colors ${
                filters.issue === key
                  ? 'bg-primary-500 text-dark-900 border-primary-500'
                  : 'border-dark-600 text-dark-200 hover:border-primary-500'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div>
          <div className="flex items-baseline justify-between gap-2 mb-2">
            <p className="text-sm text-dark-100">
              {included.length} {included.length === 1 ? 'product' : 'products'} in this export
              {removed.length ? ` · ${removed.length} removed` : ''}
            </p>
          </div>
          <div className="relative mb-2">
            <Search className="w-4 h-4 text-dark-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              className={`${INPUT} w-full pl-9`}
              placeholder="Find a product to remove…"
              value={finder}
              onChange={(e) => setFinder(e.target.value)}
              aria-label="Find a product to remove"
              disabled={busy}
            />
          </div>
          <div className="max-h-52 overflow-y-auto rounded-lg border border-dark-600 divide-y divide-dark-700">
            {shown.map((p) => (
              <div key={p.id} className="flex items-center justify-between gap-2 px-3 py-1.5">
                <span className="text-sm text-dark-100 truncate">
                  <span className="font-mono text-dark-50">{modelLabel(p)}</span>
                  <span className="text-dark-300 ml-2">{p.name}</span>
                  {!p.is_active && <span className="ml-2 text-xs text-dark-400">Inactive</span>}
                </span>
                <button
                  type="button"
                  className="text-dark-300 hover:text-red-400 p-1 flex-shrink-0"
                  aria-label={`Remove ${modelLabel(p) || p.name} from this export`}
                  onClick={() => setExcluded((prev) => (prev.includes(p.id) ? prev : [...prev, p.id]))}
                  disabled={busy}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            ))}
            {!shown.length && (
              <p className="p-4 text-sm text-center text-dark-400">No products match these filters.</p>
            )}
          </div>
          {matches.length > shown.length && (
            <p className="mt-1 text-xs text-dark-400">
              Showing {shown.length} of {matches.length}. Search to find one to remove.
            </p>
          )}
          {!!removed.length && (
            <div className="flex flex-wrap gap-2 mt-2">
              {removed.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs border border-dark-600 text-dark-200 hover:border-primary-500"
                  onClick={() => setExcluded((prev) => prev.filter((id) => id !== p.id))}
                  disabled={busy}
                >
                  {modelLabel(p) || p.name}
                  <span className="text-dark-400">undo</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" size="sm" variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="button" size="sm" onClick={download} disabled={busy || !included.length}>
            {busy ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : null}
            Download
          </Button>
        </div>
      </div>
    </Modal>
  );
}
