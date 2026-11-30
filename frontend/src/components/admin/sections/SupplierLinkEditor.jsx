import { useState } from 'react';
import Card from '../../ui/Card';
import Button from '../../ui/Button';
import apiClient from '../../../config/apiClient';
import { ExternalLink } from 'lucide-react';
import { AdminPage, AdminPageHeader } from '../ui/AdminPage';
import { SUPPLIER_TYPE_OPTIONS } from './supplierLinkTypes';
import ImagePickerField from '../media/ImagePickerField';
import { FieldError, useFormFeedback } from '../formFeedback.jsx';
import { requiredErrors } from '../formFeedback';

const INPUT =
  'w-full px-4 py-2 bg-dark-700 border border-dark-600 rounded-lg text-dark-50 focus:border-primary-500 focus:ring-1 focus:ring-primary-500 outline-none transition-all';
const LABEL = 'block text-sm font-medium text-dark-200 mb-2';

/**
 * Create / edit one supplier link (an outside catalog we order from on request)
 */
const SupplierLinkEditor = ({ source, onBack, onSave }) => {
  const [formData, setFormData] = useState({
    name: source?.name || '',
    material_type: source?.material_type || 'laminate',
    url: source?.url || '',
    description: source?.description || '',
    logo_url: source?.logo_url || '',
    is_active: source?.is_active !== false,
  });
  const [saving, setSaving] = useState(false);
  const feedback = useFormFeedback();

  const handleChange = (field, value) => {
    feedback.clear(field);
    setFormData((prev) => ({ ...prev, [field]: value }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const errors = requiredErrors(formData, { name: 'Name', url: 'Link' });
    if (Object.keys(errors).length) {
      feedback.reveal(errors);
      return;
    }
    setSaving(true);
    const payload = {
      ...formData,
      name: formData.name.trim(),
      url: formData.url.trim(),
      description: formData.description.trim() || null,
      logo_url: formData.logo_url.trim() || null,
    };
    try {
      if (source) {
        await apiClient.put(`/api/v1/admin/material-sources/${source.id}`, payload);
      } else {
        await apiClient.post('/api/v1/admin/material-sources', payload);
      }
      onSave();
    } catch (err) {
      feedback.fail(err, ['name', 'url', 'material_type'], 'Failed to save supplier link');
    } finally {
      setSaving(false);
    }
  };

  const busy = saving;

  return (
    <AdminPage width="default">
      <AdminPageHeader
        onBack={onBack}
        backDisabled={busy}
        backLabel="Back to Supplier Links"
        eyebrow="Materials & Options"
        title={source ? `Edit: ${source.name}` : 'Add Supplier Link'}
        description="A supplier catalog customers can pick from; we order the material on request."
      />

      <form ref={feedback.formRef} noValidate onSubmit={handleSubmit}>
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
                  placeholder="e.g. Wilsonart"
                />
                <FieldError id="name" error={feedback.errors.name} />
              </div>
              <div>
                <label className={LABEL} htmlFor="supplier-type">Type *</label>
                <select
                  id="supplier-type"
                  value={formData.material_type}
                  onChange={(e) => handleChange('material_type', e.target.value)}
                  className={INPUT}
                >
                  {SUPPLIER_TYPE_OPTIONS.map(({ value, label }) => (
                    <option key={value} value={value}>{label}</option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className={LABEL} htmlFor="url">Link *</label>
              <div className="flex gap-2">
                <input
                  required
                  maxLength={500}
                  value={formData.url}
                  onChange={(e) => handleChange('url', e.target.value)}
                  {...feedback.propsFor('url', INPUT)}
                  placeholder="https://www.wilsonart.com/laminate"
                />
                <FieldError id="url" error={feedback.errors.url} />
                {formData.url.trim() && (
                  <a
                    href={/^https?:\/\//i.test(formData.url.trim()) ? formData.url.trim() : `https://${formData.url.trim()}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center rounded-lg border border-dark-600 px-3 text-dark-200 hover:bg-dark-700"
                    title="Open link"
                  >
                    <ExternalLink className="h-4 w-4" />
                  </a>
                )}
              </div>
              <p className="mt-1 text-xs text-dark-400">Full web address. A bare domain like wilsonart.com gets https:// added.</p>
            </div>

            <div>
              <label className={LABEL} htmlFor="supplier-note">Customer note</label>
              <textarea
                id="supplier-note"
                rows={3}
                value={formData.description}
                onChange={(e) => handleChange('description', e.target.value)}
                className={INPUT}
                placeholder="Choose any HPL pattern at wilsonart.com and give its pattern number in your quote request."
              />
              <p className="mt-1 text-xs text-dark-400">Shown next to the link on product and materials pages.</p>
            </div>

            <div className="space-y-3">
              <ImagePickerField
                value={formData.logo_url}
                onChange={(url) => handleChange('logo_url', url)}
                subfolder="suppliers"
                label="Logo (optional)"
                previewClassName="h-24 w-56"
                disabled={saving}
              />
              <div>
                <label className="mb-1 block text-xs text-dark-300" htmlFor="supplier-logo">Or paste an image URL</label>
                <input
                  id="supplier-logo"
                  value={formData.logo_url}
                  onChange={(e) => handleChange('logo_url', e.target.value)}
                  className={INPUT}
                  placeholder="https://…"
                />
              </div>
            </div>

            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={formData.is_active}
                onChange={(e) => handleChange('is_active', e.target.checked)}
                className="rounded border-dark-500"
              />
              <span className="text-dark-200">Active (shown on the website)</span>
            </label>

            <div className="flex justify-end gap-3 border-t border-dark-700 pt-4">
              <Button type="button" variant="outline" onClick={onBack} disabled={busy}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy}>
                {saving ? 'Saving…' : source ? 'Save Changes' : 'Add Supplier Link'}
              </Button>
            </div>
          </div>
        </Card>
      </form>
    </AdminPage>
  );
};

export default SupplierLinkEditor;
