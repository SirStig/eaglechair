import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDown, ArrowUp, ExternalLink, Eye, Plus, Search, Star, Trash2, X } from 'lucide-react';
import Card from '../../../ui/Card';
import Button from '../../../ui/Button';
import ImagePickerField from '../../media/ImagePickerField';
import BarstoolStage from '../../../barstools/BarstoolStage';
import { AdminPage, AdminPageHeader } from '../../ui/AdminPage';
import { useToast } from '../../../../contexts/ToastContext';
import { apiErrorText } from '../../formFeedback';
import { resolveImageUrl } from '../../../../utils/apiHelpers';
import { barstoolAdminService } from '../../../../services/barstoolService';
import { NudgeField, StatusPill } from './barstoolAdminUi';
import { CUTOUT_HELP, INPUT, LABEL, formatAddOn, stageBase, stageTop } from './barstoolAdmin';

const Thumb = ({ base }) => {
  const url = base.cutout_url || base.photo_url;
  return url ? (
    <img src={resolveImageUrl(url)} alt="" className="h-12 w-12 shrink-0 rounded border border-dark-600 bg-white object-contain p-0.5" loading="lazy" />
  ) : (
    <div className="h-12 w-12 shrink-0 rounded border border-dashed border-dark-600 bg-dark-700" />
  );
};

/**
 * Barstool top settings: the top's cutout and nudge, which bases it accepts
 * (in order), its default base, and a live preview with the joint guide.
 */
const BarstoolTopEditor = ({ top, bases, onBack, onSave, onRemoved }) => {
  const toast = useToast();
  const product = top.product;
  const [form, setForm] = useState({
    cutout_url: top.cutout_url || '',
    nudge_y: top.nudge_y || 0,
    is_active: top.is_active,
    base_ids: top.base_ids,
    default_base_id: top.default_base_id,
  });
  const [previewBaseId, setPreviewBaseId] = useState(top.default_base_id ?? top.base_ids[0] ?? null);
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);

  const baseById = useMemo(() => new Map(bases.map((b) => [b.id, b])), [bases]);
  const selected = form.base_ids.map((id) => baseById.get(id)).filter(Boolean);
  const available = useMemo(() => {
    const q = search.trim().toLowerCase();
    return bases.filter((b) => !form.base_ids.includes(b.id) && (!q || b.name.toLowerCase().includes(q)));
  }, [bases, form.base_ids, search]);
  const previewBase = baseById.get(previewBaseId) || selected[0] || null;

  const update = (changes) => setForm((prev) => ({ ...prev, ...changes }));

  const addBase = (id) => {
    const base_ids = [...form.base_ids, id];
    update({ base_ids, default_base_id: form.default_base_id ?? id });
    setPreviewBaseId(id);
  };

  const removeBase = (id) => {
    const base_ids = form.base_ids.filter((b) => b !== id);
    update({
      base_ids,
      default_base_id: form.default_base_id === id ? base_ids[0] ?? null : form.default_base_id,
    });
    if (previewBaseId === id) setPreviewBaseId(base_ids[0] ?? null);
  };

  const moveBase = (index, delta) => {
    const next = [...form.base_ids];
    const target = index + delta;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    update({ base_ids: next });
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const saved = await barstoolAdminService.updateTop(top.id, {
        cutout_url: form.cutout_url || null,
        nudge_y: form.nudge_y,
        is_active: form.is_active,
        base_ids: form.base_ids,
        default_base_id: form.default_base_id,
      });
      onSave(saved);
    } catch (err) {
      toast.error(apiErrorText(err, 'Failed to save barstool'));
    } finally {
      setSaving(false);
    }
  };

  const handleRemove = async () => {
    if (!confirm(`Stop offering base changes for "${product?.name}"? The product itself is not changed.`)) return;
    setSaving(true);
    try {
      await barstoolAdminService.deleteTop(top.id);
      onRemoved();
    } catch (err) {
      toast.error(apiErrorText(err, 'Failed to remove barstool'));
      setSaving(false);
    }
  };

  const activeSelected = selected.filter((b) => b.is_active);

  return (
    <AdminPage>
      <AdminPageHeader
        onBack={onBack}
        backDisabled={saving}
        backLabel="Back to Barstools"
        eyebrow="Products · Barstools"
        title={product?.name || 'Barstool'}
        description={`Model ${product?.model_number || '—'}. Choose which bases fit this top and how the cutouts line up. The catalog photo of the stool is not changed.`}
        actions={
          <>
            {product && (
              <Link
                to={`/admin/catalog?edit=${product.id}`}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-3 text-sm text-dark-200 hover:bg-dark-700 hover:text-dark-50"
              >
                <ExternalLink className="h-4 w-4" /> Edit product
              </Link>
            )}
            <Button variant="ghost" size="sm" onClick={handleRemove} disabled={saving} className="text-red-300 hover:text-red-200">
              <Trash2 className="mr-1.5 h-4 w-4" /> Remove
            </Button>
          </>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
        <div className="space-y-6">
          <Card className="bg-dark-800 border-dark-700">
            <div className="space-y-5">
              <h2 className="font-serif text-lg font-bold text-dark-50">Top cutout</h2>
              <ImagePickerField
                value={form.cutout_url}
                onChange={(url) => update({ cutout_url: url })}
                subfolder="barstools"
                label="Top cutout (optional)"
                help={`${CUTOUT_HELP} Without one, customers see the product photo next to the base photo.`}
                previewClassName="h-48 w-full"
                disabled={saving}
              />
              <NudgeField id="top-nudge" value={form.nudge_y} onChange={(v) => update({ nudge_y: v })} disabled={saving} />
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={form.is_active}
                  onChange={(e) => update({ is_active: e.target.checked })}
                  className="rounded border-dark-500"
                />
                <span className="text-dark-200">Offer “Change the base” for this product</span>
              </label>
            </div>
          </Card>

          <Card className="bg-dark-800 border-dark-700">
            <div className="space-y-4">
              <div>
                <h2 className="font-serif text-lg font-bold text-dark-50">Compatible bases</h2>
                <p className="text-sm text-dark-300">In the order customers see them. The starred base is selected when the page opens.</p>
              </div>

              {selected.length === 0 ? (
                <p className="rounded-lg border border-dashed border-dark-600 p-4 text-center text-sm text-dark-300">
                  No bases yet. Add at least one below; until then the button stays hidden on the website.
                </p>
              ) : (
                <ol className="divide-y divide-dark-700 rounded-lg border border-dark-700">
                  {selected.map((base, index) => {
                    const isDefault = form.default_base_id === base.id;
                    const isPreview = previewBase?.id === base.id;
                    return (
                      <li key={base.id} className={`flex items-center gap-3 p-2.5 ${isPreview ? 'bg-primary-500/5' : ''}`}>
                        <Thumb base={base} />
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium text-dark-50">{base.name}</p>
                          <p className="text-xs text-dark-300">
                            {formatAddOn(base.price_adjustment)}
                            {!base.cutout_url && ' · no cutout'}
                            {!base.is_active && ' · hidden'}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-0.5">
                          <button
                            type="button"
                            onClick={() => update({ default_base_id: base.id })}
                            className={`rounded p-2 ${isDefault ? 'text-primary-400' : 'text-dark-400 hover:text-dark-100'}`}
                            title={isDefault ? 'Default base' : 'Make default'}
                            aria-label={isDefault ? `${base.name} is the default` : `Make ${base.name} the default`}
                            aria-pressed={isDefault}
                          >
                            <Star className={`h-4 w-4 ${isDefault ? 'fill-current' : ''}`} />
                          </button>
                          <button
                            type="button"
                            onClick={() => setPreviewBaseId(base.id)}
                            className={`rounded p-2 ${isPreview ? 'text-primary-400' : 'text-dark-300 hover:text-dark-50'}`}
                            title="Preview"
                            aria-label={`Preview ${base.name}`}
                          >
                            <Eye className="h-4 w-4" />
                          </button>
                          <button type="button" onClick={() => moveBase(index, -1)} disabled={index === 0} className="rounded p-2 text-dark-300 hover:text-dark-50 disabled:opacity-30" aria-label="Move up">
                            <ArrowUp className="h-4 w-4" />
                          </button>
                          <button type="button" onClick={() => moveBase(index, 1)} disabled={index === selected.length - 1} className="rounded p-2 text-dark-300 hover:text-dark-50 disabled:opacity-30" aria-label="Move down">
                            <ArrowDown className="h-4 w-4" />
                          </button>
                          <button type="button" onClick={() => removeBase(base.id)} className="rounded p-2 text-red-300 hover:bg-red-900/20" aria-label={`Remove ${base.name}`}>
                            <X className="h-4 w-4" />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}

              {bases.length > form.base_ids.length && (
                <div className="space-y-2 border-t border-dark-700 pt-4">
                  <label className={LABEL} htmlFor="base-search">Add a base</label>
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-dark-400" />
                    <input
                      id="base-search"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      className={`${INPUT} pl-9`}
                      placeholder="Search bases…"
                    />
                  </div>
                  <ul className="max-h-72 space-y-1 overflow-y-auto">
                    {available.map((base) => (
                      <li key={base.id}>
                        <button
                          type="button"
                          onClick={() => addBase(base.id)}
                          className="flex w-full items-center gap-3 rounded-lg p-2 text-left hover:bg-dark-700"
                        >
                          <Thumb base={base} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-dark-50">{base.name}</span>
                            <span className="text-xs text-dark-300">{formatAddOn(base.price_adjustment)}</span>
                          </span>
                          {!base.is_active && <StatusPill active={false} />}
                          <Plus className="h-4 w-4 shrink-0 text-primary-400" />
                        </button>
                      </li>
                    ))}
                    {available.length === 0 && <li className="p-2 text-sm text-dark-400">No matching bases.</li>}
                  </ul>
                </div>
              )}
              {bases.length === 0 && (
                <p className="text-sm text-dark-300">Create bases on the Bases tab first.</p>
              )}
            </div>
          </Card>

          <div className="flex justify-end gap-3">
            <Button type="button" variant="outline" onClick={onBack} disabled={saving}>
              Cancel
            </Button>
            <Button type="button" onClick={handleSave} disabled={saving}>
              {saving ? 'Saving…' : 'Save Changes'}
            </Button>
          </div>
        </div>

        <Card className="bg-dark-800 border-dark-700 lg:sticky lg:top-20 lg:self-start">
          <div className="space-y-4">
            <div>
              <h2 className="font-serif text-lg font-bold text-dark-50">Preview</h2>
              <p className="text-xs text-dark-300">
                {form.cutout_url && previewBase?.cutout_url
                  ? 'Both cutouts are stacked. Nudge them until they meet on the dashed joint line.'
                  : 'Customers see the two photos side by side until both the top and this base have a cutout.'}
              </p>
            </div>
            <BarstoolStage top={stageTop(product, form)} base={stageBase(previewBase)} showGuide />
            {activeSelected.length === 0 && selected.length > 0 && (
              <p className="text-xs text-amber-300">Every attached base is hidden, so the button won’t show.</p>
            )}
          </div>
        </Card>
      </div>
    </AdminPage>
  );
};

export default BarstoolTopEditor;
