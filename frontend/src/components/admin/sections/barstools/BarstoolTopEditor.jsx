import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDown, ArrowUp, ExternalLink, Eye, Plus, Search, Star, X } from 'lucide-react';
import Card from '../../../ui/Card';
import Button from '../../../ui/Button';
import ImagePickerField from '../../media/ImagePickerField';
import BarstoolStage from '../../../barstools/BarstoolStage';
import { AdminPage, AdminPageHeader } from '../../ui/AdminPage';
import { barstoolPublicView } from '../../ui/viewOnSite';
import { useToast } from '../../../../contexts/ToastContext';
import { apiErrorText } from '../../formFeedback';
import { resolveImageUrl } from '../../../../utils/apiHelpers';
import ResponsiveImage from '../../../ui/ResponsiveImage';
import { barstoolAdminService } from '../../../../services/barstoolService';
import { PlacementFields, StatusPill } from './barstoolAdminUi';
import { CUTOUT_HELP, INPUT, LABEL, formatAddOn, movedPlacement, stageBase, stageTop } from './barstoolAdmin';

const Thumb = ({ base }) => {
  const url = base.cutout_url || base.photo_url;
  return url ? (
    <ResponsiveImage src={resolveImageUrl(url)} alt="" sizes="48px" fullResolution={false} className="h-12 w-12 shrink-0 rounded border border-dark-600 bg-white object-contain p-0.5" loading="lazy" />
  ) : (
    <div className="h-12 w-12 shrink-0 rounded border border-dashed border-dark-600 bg-dark-700" />
  );
};

/**
 * One barstool product's settings: on / off (or follow its categories), the
 * top photo, cutout and placement, every base or a chosen list (in order),
 * the default base, and a live preview with the joint guide.
 */
const BarstoolTopEditor = ({ row, bases, publicEnabled, onBack, onSave }) => {
  const toast = useToast();
  const product = row.product;
  const [form, setForm] = useState({
    enabled: row.enabled,
    photo_url: row.photo_url || '',
    cutout_url: row.cutout_url || '',
    nudge_y: row.nudge_y || 0,
    nudge_x: row.nudge_x || 0,
    scale: row.scale || 100,
    base_ids: row.base_ids,
    default_base_id: row.default_base_id,
  });
  const [chooseBases, setChooseBases] = useState(row.base_ids.length > 0);
  const [previewBaseId, setPreviewBaseId] = useState(row.default_base_id ?? row.base_ids[0] ?? null);
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);

  const baseById = useMemo(() => new Map(bases.map((b) => [b.id, b])), [bases]);
  const activeBases = useMemo(() => bases.filter((b) => b.is_active), [bases]);
  const selected = chooseBases
    ? form.base_ids.map((id) => baseById.get(id)).filter(Boolean)
    : activeBases;
  const available = useMemo(() => {
    const q = search.trim().toLowerCase();
    return bases.filter((b) => !form.base_ids.includes(b.id) && (!q || b.name.toLowerCase().includes(q)));
  }, [bases, form.base_ids, search]);
  const previewBase = baseById.get(previewBaseId) || selected[0] || null;
  const followsOn = Boolean(row.category_source);
  const isOn = form.enabled ?? followsOn;

  const update = (changes) => setForm((prev) => ({ ...prev, ...changes }));

  const setMode = (choose) => {
    setChooseBases(choose);
    if (choose && form.base_ids.length === 0) {
      const ids = activeBases.map((b) => b.id);
      update({ base_ids: ids, default_base_id: ids.includes(form.default_base_id) ? form.default_base_id : ids[0] ?? null });
    }
  };

  const addBase = (id) => {
    update({ base_ids: [...form.base_ids, id], default_base_id: form.default_base_id ?? id });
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
    if (chooseBases && form.base_ids.length === 0) {
      toast.error('Choose at least one base, or switch back to “Every active base”.');
      return;
    }
    setSaving(true);
    try {
      const base_ids = chooseBases ? form.base_ids : [];
      const offered = chooseBases ? base_ids : activeBases.map((b) => b.id);
      const defaultId = form.default_base_id;
      // The first base is the default anyway; storing it would pin it
      const default_base_id = offered.includes(defaultId) && defaultId !== offered[0] ? defaultId : null;
      const saved = await barstoolAdminService.saveProduct(row.product_id, {
        enabled: form.enabled,
        photo_url: form.photo_url || null,
        cutout_url: form.cutout_url || null,
        nudge_y: form.nudge_y,
        nudge_x: form.nudge_x,
        scale: form.scale,
        base_ids,
        default_base_id,
      });
      onSave(saved);
    } catch (err) {
      toast.error(apiErrorText(err, 'Failed to save barstool'));
    } finally {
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
        description={`Model ${product?.model_number || '—'}. Which bases customers can pick for this stool, and the top-only images used on the customize page. The product's catalog photos are not changed.`}
        view={barstoolPublicView(row, publicEnabled)}
        actions={
          product && (
            <Link
              to={`/admin/catalog?edit=${product.id}`}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-3 text-sm text-dark-200 hover:bg-dark-700 hover:text-dark-50"
            >
              <ExternalLink className="h-4 w-4" /> Edit product
            </Link>
          )
        }
      />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
        <div className="space-y-6">
          <Card className="bg-dark-800 border-dark-700">
            <div className="space-y-3">
              <h2 className="font-serif text-lg font-bold text-dark-50">“Change the base” button</h2>
              <select
                aria-label="Change the base button"
                value={form.enabled == null ? '' : String(form.enabled)}
                onChange={(e) => update({ enabled: e.target.value === '' ? null : e.target.value === 'true' })}
                className={INPUT}
                disabled={saving}
              >
                <option value="">
                  {followsOn ? `Follow categories (on, from ${row.category_source})` : 'Follow categories (off)'}
                </option>
                <option value="true">On for this product</option>
                <option value="false">Off for this product</option>
              </select>
              <p className="text-xs text-dark-300">
                {isOn
                  ? 'Customers see the button on this product’s page, quick view, and catalog card.'
                  : 'The button is hidden for this product.'}
              </p>
            </div>
          </Card>

          <Card className="bg-dark-800 border-dark-700">
            <div className="space-y-5">
              <div>
                <h2 className="font-serif text-lg font-bold text-dark-50">Top images</h2>
                <p className="text-sm text-dark-300">
                  Images of just the seat and back, without legs. The product’s own photos show the whole stool, so they’re only used when these are empty.
                </p>
              </div>
              <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                <ImagePickerField
                  value={form.photo_url}
                  onChange={(url) => update({ photo_url: url })}
                  subfolder="barstools"
                  label="Top photo"
                  help="Shown next to the base photo when there’s no cutout for the top or the base."
                  previewClassName="h-48 w-full"
                  disabled={saving}
                />
                <ImagePickerField
                  value={form.cutout_url}
                  onChange={(url) => update({ cutout_url: url })}
                  subfolder="barstools"
                  label="Top cutout (optional)"
                  help={CUTOUT_HELP}
                  previewClassName="h-48 w-full"
                  disabled={saving}
                />
              </div>
              {form.cutout_url && <PlacementFields id="top" value={form} onChange={update} disabled={saving} />}
            </div>
          </Card>

          <Card className="bg-dark-800 border-dark-700">
            <div className="space-y-4">
              <div>
                <h2 className="font-serif text-lg font-bold text-dark-50">Bases</h2>
                <p className="text-sm text-dark-300">The starred base is selected when the page opens.</p>
              </div>

              <div className="flex flex-wrap gap-4 text-sm text-dark-100">
                <label className="flex cursor-pointer items-center gap-2">
                  <input type="radio" name="base-mode" checked={!chooseBases} onChange={() => setMode(false)} disabled={saving} />
                  Every active base
                </label>
                <label className="flex cursor-pointer items-center gap-2">
                  <input type="radio" name="base-mode" checked={chooseBases} onChange={() => setMode(true)} disabled={saving} />
                  Only these bases
                </label>
              </div>

              {selected.length === 0 ? (
                <p className="rounded-lg border border-dashed border-dark-600 p-4 text-center text-sm text-dark-300">
                  {chooseBases ? 'No bases chosen yet. Add at least one below.' : 'No active bases yet. Add them on the Bases tab.'}
                </p>
              ) : (
                <ol className="divide-y divide-dark-700 rounded-lg border border-dark-700">
                  {selected.map((base, index) => {
                    const isDefault = (form.default_base_id ?? selected[0]?.id) === base.id;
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
                          {chooseBases && (
                            <>
                              <button type="button" onClick={() => moveBase(index, -1)} disabled={index === 0} className="rounded p-2 text-dark-300 hover:text-dark-50 disabled:opacity-30" aria-label="Move up">
                                <ArrowUp className="h-4 w-4" />
                              </button>
                              <button type="button" onClick={() => moveBase(index, 1)} disabled={index === selected.length - 1} className="rounded p-2 text-dark-300 hover:text-dark-50 disabled:opacity-30" aria-label="Move down">
                                <ArrowDown className="h-4 w-4" />
                              </button>
                              <button type="button" onClick={() => removeBase(base.id)} className="rounded p-2 text-red-300 hover:bg-red-900/20" aria-label={`Remove ${base.name}`}>
                                <X className="h-4 w-4" />
                              </button>
                            </>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}

              {chooseBases && bases.length > form.base_ids.length && (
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
                  ? 'The top sits on the dashed joint line and the base hangs from it. Size and drag the top until the two meet. Base placement is set on each base.'
                  : 'Customers see the two photos side by side until both the top and this base have a cutout.'}
              </p>
            </div>
            <BarstoolStage
              top={stageTop(product, form)}
              base={stageBase(previewBase)}
              showGuide
              onMoveTop={saving ? undefined : (moved) => update(movedPlacement(moved))}
            />
            {chooseBases && activeSelected.length === 0 && selected.length > 0 && (
              <p className="text-xs text-amber-300">Every chosen base is hidden, so the button won’t show.</p>
            )}
          </div>
        </Card>
      </div>
    </AdminPage>
  );
};

export default BarstoolTopEditor;
