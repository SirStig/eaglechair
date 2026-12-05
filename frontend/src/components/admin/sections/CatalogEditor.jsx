import { useState } from 'react';
import Card from '../../ui/Card';
import Button from '../../ui/Button';
import apiClient from '../../../config/apiClient';
import ImagePickerField from '../media/ImagePickerField';
import DocumentPickerField from '../media/DocumentPickerField';
import { CATALOG_TYPE_OPTIONS } from '../../../utils/catalogTypes';
import { AdminPage, AdminPageHeader } from '../ui/AdminPage';
import { catalogPublicView } from '../ui/viewOnSite';
import { FieldError, useFormFeedback } from '../formFeedback.jsx';
import { requiredErrors } from '../formFeedback';

/**
 * Catalog Editor Component
 * Separate component for editing/creating catalogs with PDF and thumbnail upload
 */
const CatalogEditor = ({ catalog, onBack, onSave }) => {
  const [formData, setFormData] = useState({
    title: catalog?.title || '',
    description: catalog?.description || '',
    catalog_type: catalog?.catalog_type || 'full_catalog',
    version: catalog?.version || '',
    year: catalog?.year || '',
    display_order: catalog?.display_order || 0,
    is_active: catalog?.is_active !== false,
    is_featured: catalog?.is_featured || false,
    file_url: catalog?.file_url || '',
    thumbnail_url: catalog?.thumbnail_url || ''
  });
  const [saving, setSaving] = useState(false);
  const feedback = useFormFeedback();

  const handleChange = (field, value) => {
    feedback.clear(field);
    setFormData(prev => ({ ...prev, [field]: value }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const errors = requiredErrors(formData, { title: 'Title', catalog_type: 'Catalog type', file_url: 'Catalog PDF' });
    if (Object.keys(errors).length) {
      feedback.reveal(errors);
      feedback.toast.error('Please fix the highlighted fields.');
      return;
    }
    setSaving(true);
    
    try {
      const submitFormData = new FormData();
      
      // Required fields - always send these (non-empty)
      submitFormData.append('title', formData.title.trim());
      submitFormData.append('catalog_type', formData.catalog_type);
      
      // Optional text fields - send empty string if not provided
      submitFormData.append('description', formData.description || '');
      submitFormData.append('version', formData.version || '');
      submitFormData.append('year', formData.year || '');
      
      // Numeric fields
      submitFormData.append('display_order', String(formData.display_order || 0));
      
      // Boolean fields - FastAPI Form() with bool type expects "true"/"false" (lowercase) strings
      // FormData can only send strings, so convert boolean to lowercase string
      submitFormData.append('is_active', formData.is_active !== false ? 'true' : 'false');
      submitFormData.append('is_featured', formData.is_featured === true ? 'true' : 'false');
      
      // The file itself is uploaded (or picked) through the document library
      submitFormData.append('file_url', formData.file_url);
      
      // Thumbnail URL - send if we have one (from previous upload or existing)
      if (formData.thumbnail_url) {
        submitFormData.append('thumbnail_url', formData.thumbnail_url);
      }
      
      if (catalog) {
        // Update existing catalog
        await apiClient.put(`/api/v1/admin/catalog/catalogs/${catalog.id}`, submitFormData);
      } else {
        // Create new catalog
        await apiClient.post('/api/v1/admin/catalog/catalogs', submitFormData);
      }
      onSave();
    } catch (error) {
      console.error('Failed to save catalog:', error);
      feedback.fail(error, ['title', 'catalog_type', 'file_url', 'year'], 'Failed to save catalog');
    } finally {
      setSaving(false);
    }
  };

  return (
    <AdminPage>
      <AdminPageHeader
        eyebrow="Publishing"
        title={catalog ? `Edit: ${catalog.title}` : 'Create Catalog'}
        description={catalog ? 'Update catalog details and files' : 'Add a new virtual catalog or guide'}
        onBack={onBack}
        backDisabled={saving}
        backLabel="Back to Virtual Catalogs"
        view={catalogPublicView(catalog)}
      />

      {/* Form */}
      <form ref={feedback.formRef} noValidate onSubmit={handleSubmit}>
        <Card className="bg-dark-800 border-dark-700">
          <div className="space-y-6">
            {/* Basic Information */}
            <div>
              <h3 className="text-lg font-semibold text-dark-50 mb-4 pb-2 border-b border-dark-600">
                Basic Information
              </h3>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label htmlFor="title" className="block text-sm font-medium text-dark-200 mb-2">
                    Title *
                  </label>
                  <input
                    type="text"
                    value={formData.title}
                    onChange={(e) => handleChange('title', e.target.value)}
                    {...feedback.propsFor('title', 'w-full px-4 py-2 bg-dark-700 border border-dark-600 rounded-lg text-dark-50 focus:border-primary-500 focus:ring-1 focus:ring-primary-500 outline-none transition-all')}
                    placeholder="e.g., 2024 Product Catalog"
                  />
                  <FieldError id="title" error={feedback.errors.title} />
                </div>
                <div>
                  <label htmlFor="catalog_type" className="block text-sm font-medium text-dark-200 mb-2">
                    Catalog Type *
                  </label>
                  <select
                    value={formData.catalog_type}
                    onChange={(e) => handleChange('catalog_type', e.target.value)}
                    {...feedback.propsFor('catalog_type', 'w-full px-4 py-2 bg-dark-700 border border-dark-600 rounded-lg text-dark-50 focus:border-primary-500 focus:ring-1 focus:ring-primary-500 outline-none transition-all')}
                  >
                    {CATALOG_TYPE_OPTIONS.map(({ value, label }) => (
                      <option key={value} value={value}>{label}</option>
                    ))}
                  </select>
                  <FieldError id="catalog_type" error={feedback.errors.catalog_type} />
                </div>
              </div>
              <div className="mt-4">
                <label className="block text-sm font-medium text-dark-200 mb-2">
                  Description
                </label>
                <textarea
                  value={formData.description}
                  onChange={(e) => handleChange('description', e.target.value)}
                  rows={3}
                  className="w-full px-4 py-2 bg-dark-700 border border-dark-600 rounded-lg text-dark-50 focus:border-primary-500 focus:ring-1 focus:ring-primary-500 outline-none transition-all"
                  placeholder="Brief description of this catalog"
                />
              </div>
              <div className="grid grid-cols-2 gap-4 mt-4">
                <div>
                  <label className="block text-sm font-medium text-dark-200 mb-2">
                    Version
                  </label>
                  <input
                    type="text"
                    value={formData.version}
                    onChange={(e) => handleChange('version', e.target.value)}
                    className="w-full px-4 py-2 bg-dark-700 border border-dark-600 rounded-lg text-dark-50 focus:border-primary-500 focus:ring-1 focus:ring-primary-500 outline-none transition-all"
                    placeholder="e.g., 1.0, 2.3"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-dark-200 mb-2">
                    Year
                  </label>
                  <input
                    type="text"
                    value={formData.year}
                    onChange={(e) => handleChange('year', e.target.value)}
                    className="w-full px-4 py-2 bg-dark-700 border border-dark-600 rounded-lg text-dark-50 focus:border-primary-500 focus:ring-1 focus:ring-primary-500 outline-none transition-all"
                    placeholder="e.g., 2024"
                    maxLength={4}
                  />
                </div>
              </div>
            </div>

            {/* PDF File Upload */}
            <div>
              <h3 className="text-lg font-semibold text-dark-50 mb-4 pb-2 border-b border-dark-600">
                PDF File
              </h3>
              <div
                id="file_url"
                tabIndex={-1}
                aria-invalid={feedback.errors.file_url ? true : undefined}
                aria-describedby={feedback.errors.file_url ? 'file_url-error' : undefined}
                className={feedback.errors.file_url ? 'rounded-xl ring-2 ring-red-500' : undefined}
              >
              <DocumentPickerField
                value={formData.file_url}
                onChange={(url) => handleChange('file_url', url)}
                subfolder="catalogs"
                label="Catalog PDF *"
                libraryTitle="Choose the catalog PDF"
                previewTitle={formData.title || 'Catalog'}
                disabled={saving}
              />
              <FieldError id="file_url" error={feedback.errors.file_url} />
              </div>
            </div>

            {/* Thumbnail Upload */}
            <div>
              <h3 className="text-lg font-semibold text-dark-50 mb-4 pb-2 border-b border-dark-600">
                Cover Image (Thumbnail)
              </h3>
              <ImagePickerField
                value={formData.thumbnail_url}
                onChange={(url) => handleChange('thumbnail_url', url)}
                subfolder="catalogs"
                label="Thumbnail Image"
                objectFit="cover"
                previewClassName="w-48 h-32"
                disabled={saving}
              />
            </div>

            {/* Display Options */}
            <div>
              <h3 className="text-lg font-semibold text-dark-50 mb-4 pb-2 border-b border-dark-600">
                Display Options
              </h3>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-dark-200 mb-2">
                    Display Order
                  </label>
                  <input
                    type="number"
                    value={formData.display_order}
                    onChange={(e) => handleChange('display_order', parseInt(e.target.value) || 0)}
                    className="w-full px-4 py-2 bg-dark-700 border border-dark-600 rounded-lg text-dark-50 focus:border-primary-500 focus:ring-1 focus:ring-primary-500 outline-none transition-all"
                    min="0"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-4 mt-4">
                <label className="flex items-center gap-2 px-4 py-2 bg-dark-700 border border-dark-600 rounded-lg cursor-pointer hover:border-dark-500 transition-colors">
                  <input
                    type="checkbox"
                    checked={formData.is_active}
                    onChange={(e) => handleChange('is_active', e.target.checked)}
                    className="w-4 h-4 rounded bg-dark-600 border-dark-500 text-primary-500 focus:ring-2 focus:ring-primary-500"
                  />
                  <span className="text-sm text-dark-200 font-medium">Active</span>
                </label>
                <label className="flex items-center gap-2 px-4 py-2 bg-dark-700 border border-dark-600 rounded-lg cursor-pointer hover:border-dark-500 transition-colors">
                  <input
                    type="checkbox"
                    checked={formData.is_featured}
                    onChange={(e) => handleChange('is_featured', e.target.checked)}
                    className="w-4 h-4 rounded bg-dark-600 border-dark-500 text-primary-500 focus:ring-2 focus:ring-primary-500"
                  />
                  <span className="text-sm text-dark-200 font-medium">Featured</span>
                </label>
              </div>
            </div>
          </div>
        </Card>

        {/* Action Buttons */}
        <div className="flex justify-end gap-3 mt-6">
          <Button
            type="button"
            onClick={onBack}
            disabled={saving}
            className="bg-dark-600 hover:bg-dark-500 text-dark-200 px-6 py-3"
          >
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={saving}
            className="bg-primary-600 hover:bg-primary-500 px-6 py-3"
          >
            {saving ? 'Saving...' : catalog ? 'Update Catalog' : 'Create Catalog'}
          </Button>
        </div>
      </form>
    </AdminPage>
  );
};

export default CatalogEditor;
