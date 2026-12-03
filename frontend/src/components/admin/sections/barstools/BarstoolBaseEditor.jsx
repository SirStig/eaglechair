import { useMemo, useState } from 'react';
import Card from '../../../ui/Card';
import Button from '../../../ui/Button';
import ImagePickerField from '../../media/ImagePickerField';
import BarstoolStage from '../../../barstools/BarstoolStage';
import { AdminPage, AdminPageHeader } from '../../ui/AdminPage';
import { FieldError, useFormFeedback } from '../../formFeedback.jsx';
import { requiredErrors } from '../../formFeedback';
import { barstoolAdminService } from '../../../../services/barstoolService';
import { PlacementFields } from './barstoolAdminUi';
import { CUTOUT_HELP, INPUT, LABEL, movedPlacement, stageBase, stageTop } from './barstoolAdmin';

const centsToDollars = (cents) => (cents ? (cents / 100).toFixed(2) : '');

/**
 * Create / edit a shared barstool base. The preview pairs it with any
 * barstool top so the admin can line the cutouts up before saving.
 */
const BarstoolBaseEditor = ({ base, tops, onBack, onSave }) => {
  const [formData, setFormData] = useState({
    name: base?.name || '',
    description: base?.description || '',
    price: centsToDollars(base?.price_adjustment),
    photo_url: base?.photo_url || '',
    cutout_url: base?.cutout_url || '',
    nudge_y: base?.nudge_y || 0,
    nudge_x: base?.nudge_x || 0,
    scale: base?.scale || 100,
    is_active: base?.is_active !== false,
  });
  // Barstools offering this base: every one without its own base list, plus lists that include it
  const linkedTops = useMemo(
    () => tops.filter((t) => t.base_ids.length === 0 || (base && t.base_ids.includes(base.id))),
    [tops, base]
  );
  const previewChoices = linkedTops.length ? linkedTops : tops;
  const [previewTopId, setPreviewTopId] = useState(
    () => (previewChoices.find((t) => t.cutout_url) || previewChoices[0])?.product_id ?? null
  );
  const previewTop = previewChoices.find((t) => t.product_id === previewTopId) || null;
  const [saving, setSaving] = useState(false);
  const feedback = useFormFeedback();

  const handleChange = (field, value) => {
    feedback.clear(field);
    setFormData((prev) => ({ ...prev, [field]: value }));
  };
  const updatePlacement = (changes) => setFormData((prev) => ({ ...prev, ...changes }));

  const handleSubmit = async (e) => {
    e.preventDefault();
    const errors = requiredErrors(formData, { name: 'Name' });
    const price = formData.price === '' ? 0 : Number(formData.price);
    if (!Number.isFinite(price)) errors.price = 'Enter a dollar amount, like 45 or 45.50.';
    if (Object.keys(errors).length) {
      feedback.reveal(errors);
      return;
    }
    setSaving(true);
    const payload = {
      name: formData.name.trim(),
      description: formData.description.trim() || null,
      price_adjustment: Math.round(price * 100),
      photo_url: formData.photo_url || null,
      cutout_url: formData.cutout_url || null,
      nudge_y: formData.nudge_y,
      nudge_x: formData.nudge_x,
      scale: formData.scale,
      is_active: formData.is_active,
    };
    try {
      const saved = base
        ? await barstoolAdminService.updateBase(base.id, payload)
        : await barstoolAdminService.createBase(payload);
      onSave(saved);
    } catch (err) {
      feedback.fail(err, ['name', 'price_adjustment'], 'Failed to save base');
    } finally {
      setSaving(false);
    }
  };

  return (
    <AdminPage>
      <AdminPageHeader
        onBack={onBack}
        backDisabled={saving}
        backLabel="Back to Barstools"
        eyebrow="Products · Barstools"
        title={base ? `Edit base: ${base.name}` : 'Add base'}
        description="A base is created once. Every barstool offers it unless that barstool has its own base list."
      />

      <form ref={feedback.formRef} noValidate onSubmit={handleSubmit} className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
        <Card className="bg-dark-800 border-dark-700">
          <div className="space-y-6">
            <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
              <div>
                <label className={LABEL} htmlFor="name">Name *</label>
                <input
                  required
                  maxLength={255}
                  value={formData.name}
                  onChange={(e) => handleChange('name', e.target.value)}
                  {...feedback.propsFor('name', INPUT)}
                  placeholder="e.g. Four-leg wood base"
                />
                <FieldError id="name" error={feedback.errors.name} />
              </div>
              <div>
                <label className={LABEL} htmlFor="price">Price add-on (USD)</label>
                <input
                  inputMode="decimal"
                  value={formData.price}
                  onChange={(e) => handleChange('price', e.target.value)}
                  {...feedback.propsFor('price', INPUT)}
                  placeholder="0.00"
                />
                <FieldError id="price" error={feedback.errors.price} />
                <p className="mt-1 text-xs text-dark-400">Added to each stool on the quote. Use a negative amount for a cheaper base.</p>
              </div>
            </div>

            <div>
              <label className={LABEL} htmlFor="base-description">Short description</label>
              <textarea
                id="base-description"
                rows={2}
                value={formData.description}
                onChange={(e) => handleChange('description', e.target.value)}
                className={INPUT}
                placeholder="Solid maple, 4 legs with footrest ring"
              />
            </div>

            <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
              <ImagePickerField
                value={formData.photo_url}
                onChange={(url) => handleChange('photo_url', url)}
                subfolder="barstools"
                label="Base photo"
                help="The real photo, shown when a cutout is missing."
                previewClassName="h-48 w-full"
                disabled={saving}
              />
              <ImagePickerField
                value={formData.cutout_url}
                onChange={(url) => handleChange('cutout_url', url)}
                subfolder="barstools"
                label="Cutout (optional)"
                help={CUTOUT_HELP}
                previewClassName="h-48 w-full"
                disabled={saving}
              />
            </div>

            {formData.cutout_url && (
              <PlacementFields id="base" value={formData} onChange={updatePlacement} disabled={saving} />
            )}

            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={formData.is_active}
                onChange={(e) => handleChange('is_active', e.target.checked)}
                className="rounded border-dark-500"
              />
              <span className="text-dark-200">Active (offered on the website)</span>
            </label>

            <div className="flex justify-end gap-3 border-t border-dark-700 pt-4">
              <Button type="button" variant="outline" onClick={onBack} disabled={saving}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? 'Saving…' : base ? 'Save Changes' : 'Add Base'}
              </Button>
            </div>
          </div>
        </Card>

        <Card className="bg-dark-800 border-dark-700 lg:sticky lg:top-20 lg:self-start">
          <div className="space-y-4">
            <div>
              <h2 className="font-serif text-lg font-bold text-dark-50">Preview</h2>
              <p className="text-xs text-dark-300">
                Unsaved changes show here. The base hangs from the dashed joint line; size and drag it until it meets the top.
              </p>
            </div>
            {previewChoices.length > 0 && (
              <div>
                <label className={LABEL} htmlFor="preview-top">Preview with</label>
                <select
                  id="preview-top"
                  value={previewTopId ?? ''}
                  onChange={(e) => setPreviewTopId(Number(e.target.value))}
                  className={INPUT}
                >
                  {previewChoices.map((t) => (
                    <option key={t.product_id} value={t.product_id}>
                      {t.product?.name || `Product ${t.product_id}`}{t.cutout_url ? '' : ' (no cutout)'}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <BarstoolStage
              top={stageTop(previewTop?.product, previewTop)}
              base={stageBase(formData)}
              showGuide
              onMoveBase={saving ? undefined : (moved) => updatePlacement(movedPlacement(moved))}
            />
            {base && (
              <p className="text-xs text-dark-300">
                {linkedTops.length
                  ? `Offered on ${linkedTops.length} barstool${linkedTops.length === 1 ? '' : 's'}.`
                  : 'Not offered on any barstool: every barstool has its own base list without it.'}
              </p>
            )}
          </div>
        </Card>
      </form>
    </AdminPage>
  );
};

export default BarstoolBaseEditor;
